import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { login, logout, parseClientFile, SCOPE, TokenProvider } from '../src/oauth.ts';
import { CLIENT, fakeFetch, MemoryStore } from './helpers.ts';

const tokenReply = (extra = {}) =>
  Response.json({ access_token: 'acc', refresh_token: 'nieuw-refresh', expires_in: 3600, scope: SCOPE, ...extra });

test('clientbestand: alleen Desktop app', () => {
  assert.deepEqual(parseClientFile('{"installed":{"client_id":"a","client_secret":"b","x":1}}'), { client_id: 'a', client_secret: 'b' });
  assert.throws(() => parseClientFile('{"web":{"client_id":"a","client_secret":"b"}}'), /Desktop app/);
  assert.throws(() => parseClientFile('nee'), /JSON/);
});

test('login: PKCE, state, loopback en opslag', async () => {
  const store = new MemoryStore({ 'oauth-client': CLIENT });
  const { fetchFn, calls } = fakeFetch(() => tokenReply());
  let auth!: URL;
  let visit!: Promise<number[]>;
  await login({
    store,
    fetchFn,
    openBrowser: (url) => {
      auth = new URL(url);
      const redirect = auth.searchParams.get('redirect_uri')!;
      visit = (async () => {
        const wrong = await fetch(`${redirect}/?state=fout&code=kwaad`);
        const icon = await fetch(`${redirect}/favicon.ico`);
        const ok = await fetch(`${redirect}/?state=${auth.searchParams.get('state')}&code=goed`);
        return [wrong.status, icon.status, ok.status];
      })();
    },
  });
  assert.deepEqual(await visit, [400, 404, 200]);
  assert.equal(auth.searchParams.get('scope'), SCOPE);
  assert.match(auth.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.body.code, 'goed');
  assert.equal(calls[0]!.body.redirect_uri, auth.searchParams.get('redirect_uri'));
  assert.equal(
    createHash('sha256').update(calls[0]!.body.code_verifier).digest('base64url'),
    auth.searchParams.get('code_challenge'),
  );
  assert.equal(store.values.get('refresh-token'), 'nieuw-refresh');
  await assert.rejects(fetch(auth.searchParams.get('redirect_uri')!), 'callback moet gesloten zijn');
});

test('login: weigering, ontbrekende scope en time-out slaan niets op', async () => {
  const store = new MemoryStore({ 'oauth-client': CLIENT });
  const visit = (query: string) => (url: string) => {
    const p = new URL(url).searchParams;
    void fetch(`${p.get('redirect_uri')}/?state=${p.get('state')}&${query}`);
  };
  const { fetchFn } = fakeFetch(() => tokenReply({ scope: 'openid' }));
  await assert.rejects(login({ store, fetchFn, openBrowser: visit('error=access_denied') }), /geweigerd/);
  await assert.rejects(login({ store, fetchFn, openBrowser: visit('code=x') }), /geen toegang/);
  await assert.rejects(login({ store, fetchFn, openBrowser: () => {}, timeoutMs: 20 }), /te lang/);
  assert.equal(store.values.has('refresh-token'), false);
});

test('access token wordt hergebruikt en op tijd ververst', async () => {
  let now = 0;
  const { fetchFn, calls } = fakeFetch((_, i) => tokenReply({ access_token: `acc${i}` }));
  const tokens = new TokenProvider(new MemoryStore({ 'oauth-client': CLIENT, 'refresh-token': 'r' }), fetchFn, () => now);
  assert.deepEqual(await Promise.all([tokens.get(), tokens.get()]), ['acc0', 'acc0']);
  now = 3_500_000;
  assert.equal(await tokens.get(), 'acc0');
  now = 3_541_000;
  assert.equal(await tokens.get(), 'acc1');
  assert.equal(calls.length, 2);
});

test('verlopen of ontbrekende login geeft uitleg zonder geheimen', async () => {
  const { fetchFn } = fakeFetch(() => Response.json({ error: 'invalid_grant', error_description: 'geheim-refresh' }, { status: 400 }));
  const store = new MemoryStore({ 'oauth-client': CLIENT, 'refresh-token': 'geheim-refresh' });
  await assert.rejects(new TokenProvider(store, fetchFn).get(), (e: Error) => /npm run login/.test(e.message) && !/geheim/.test(e.message));
  await assert.rejects(new TokenProvider(new MemoryStore(), fetchFn).get(), /niet ingelogd/);
});

test('logout wist het token alleen als intrekken lukte of al gebeurd was', async () => {
  const reply = (status: number, error: string) => fakeFetch(() => Response.json({ error }, { status })).fetchFn;
  const store = new MemoryStore({ 'refresh-token': 'r' });
  await assert.rejects(logout(store, reply(503, 'storing')), /bewaard/);
  assert.ok(store.values.has('refresh-token'));
  assert.equal(await logout(store, reply(400, 'invalid_token')), true);
  assert.equal(store.values.has('refresh-token'), false);
  assert.equal(await logout(store, reply(200, '')), false);
});
