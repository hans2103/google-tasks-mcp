import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { SecretStore } from './keychain.ts';

export const SCOPE = 'https://www.googleapis.com/auth/tasks';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const TIMEOUT_MS = 30_000;

export const LOGIN_HINT = 'Log in met `npm run login` in de map van google-tasks-mcp.';

export interface OAuthClient {
  client_id: string;
  client_secret: string;
}

/** Leest het JSON-bestand dat Google aanbiedt bij een OAuth-client van het type Desktop app. */
export function parseClientFile(text: string): OAuthClient {
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Het bestand bevat geen geldige JSON.');
  }
  const client = data?.installed;
  if (typeof client?.client_id !== 'string' || typeof client?.client_secret !== 'string') {
    throw new Error('Dit is geen clientbestand van het type "Desktop app".');
  }
  return { client_id: client.client_id, client_secret: client.client_secret };
}

async function readJson(response: Response): Promise<any> {
  return response.json().catch(() => ({}));
}

/** Alleen de foutcode van Google, nooit de verstuurde of ontvangen inhoud. */
function oauthErrorCode(body: any): string {
  return typeof body?.error === 'string' ? body.error : 'onbekende fout';
}

async function post(fetchFn: typeof fetch, url: string, params: Record<string, string>): Promise<Response> {
  try {
    return await fetchFn(url, {
      method: 'POST',
      body: new URLSearchParams(params),
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error('De inlogserver van Google is niet bereikbaar.');
  }
}

async function loadClient(store: SecretStore): Promise<OAuthClient> {
  const raw = await store.get('oauth-client');
  if (!raw) throw new Error('Er is nog geen OAuth-client ingesteld. Zie de README, "Installeren".');
  return JSON.parse(raw) as OAuthClient;
}

export interface AccessTokens {
  get(): Promise<string>;
  invalidate(): void;
}

/** Haalt access tokens op met het refresh token en bewaart ze alleen in het geheugen. */
export class TokenProvider implements AccessTokens {
  readonly #store: SecretStore;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  #cached: { token: string; expiresAt: number } | undefined;
  #pending: Promise<string> | undefined;

  constructor(store: SecretStore, fetchFn: typeof fetch = fetch, now: () => number = Date.now) {
    this.#store = store;
    this.#fetch = fetchFn;
    this.#now = now;
  }

  invalidate(): void {
    this.#cached = undefined;
  }

  async get(): Promise<string> {
    if (this.#cached && this.#now() < this.#cached.expiresAt) return this.#cached.token;
    this.#pending ??= this.#refresh().finally(() => (this.#pending = undefined));
    return this.#pending;
  }

  async #refresh(): Promise<string> {
    const refreshToken = await this.#store.get('refresh-token');
    if (!refreshToken) throw new Error(`Je bent niet ingelogd bij Google Tasks. ${LOGIN_HINT}`);
    const client = await loadClient(this.#store);
    const response = await post(this.#fetch, TOKEN_URL, {
      ...client,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    const body = await readJson(response);
    if (!response.ok || typeof body.access_token !== 'string') {
      const code = oauthErrorCode(body);
      if (code === 'invalid_grant') {
        throw new Error(`De toegang tot Google Tasks is verlopen of ingetrokken. ${LOGIN_HINT}`);
      }
      throw new Error(`Google gaf geen toegang: ${code} (HTTP ${response.status}).`);
    }
    // Een minuut marge, zodat een token niet onderweg verloopt.
    const lifetime = (Number(body.expires_in) || 0) - 60;
    this.#cached = { token: body.access_token, expiresAt: this.#now() + lifetime * 1000 };
    return body.access_token;
  }
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface LoginOptions {
  store: SecretStore;
  openBrowser: (url: string) => void;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Inloggen met PKCE en een tijdelijke callback die alleen op 127.0.0.1 luistert. */
export async function login({ store, openBrowser, fetchFn = fetch, timeoutMs = 300_000 }: LoginOptions): Promise<void> {
  const client = await loadClient(store);
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');

  const { promise: codePromise, resolve, reject } = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    const reply = (status: number, text: string) =>
      response
        .writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close', 'cache-control': 'no-store' })
        .end(text);
    if (request.method !== 'GET' || url.pathname !== '/') return void reply(404, 'Niet gevonden');
    // Een verzoek zonder de juiste state komt niet van onze inlogpoging: negeren en blijven wachten.
    if (!sameString(url.searchParams.get('state') ?? '', state)) return void reply(400, 'Ongeldig verzoek');
    const code = url.searchParams.get('code');
    if (code) {
      reply(200, 'Toestemming ontvangen. Je kunt dit tabblad sluiten; kijk in de terminal voor het resultaat.');
      resolve(code);
    } else {
      reply(200, 'Inloggen is afgebroken. Je kunt dit tabblad sluiten.');
      reject(new Error('Inloggen is afgebroken of geweigerd in de browser.'));
    }
  });

  await new Promise<void>((ready, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', ready);
  });
  const timer = setTimeout(() => reject(new Error('Inloggen duurde te lang. Probeer het opnieuw.')), timeoutMs);
  const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  let code: string;
  try {
    const url = new URL(AUTH_URL);
    url.search = new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: SCOPE,
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      access_type: 'offline',
      prompt: 'consent', // garandeert een nieuw refresh token bij opnieuw inloggen
    }).toString();
    openBrowser(url.toString());
    code = await codePromise;
  } finally {
    clearTimeout(timer);
    server.close();
  }

  const response = await post(fetchFn, TOKEN_URL, {
    ...client,
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
  });
  const body = await readJson(response);
  if (!response.ok) throw new Error(`Inloggen is mislukt: ${oauthErrorCode(body)} (HTTP ${response.status}).`);
  if (!String(body.scope ?? '').split(' ').includes(SCOPE)) {
    throw new Error('Je hebt geen toegang tot Google Tasks gegeven. Log opnieuw in en geef toestemming.');
  }
  if (typeof body.refresh_token !== 'string') throw new Error('Google gaf geen refresh token. Probeer het opnieuw.');
  await store.set('refresh-token', body.refresh_token);
}

/** Trekt de toegang bij Google in en wist daarna het lokale token. Geeft false als er niets in te trekken was. */
export async function logout(store: SecretStore, fetchFn: typeof fetch = fetch): Promise<boolean> {
  const token = await store.get('refresh-token');
  if (!token) return false;
  const response = await post(fetchFn, REVOKE_URL, { token });
  if (!response.ok) {
    const code = oauthErrorCode(await readJson(response));
    // invalid_token: de toegang was al ingetrokken of verlopen.
    if (code !== 'invalid_token') {
      throw new Error(`Intrekken is mislukt: ${code} (HTTP ${response.status}). Het token is bewaard; probeer het opnieuw.`);
    }
  }
  await store.delete('refresh-token');
  return true;
}
