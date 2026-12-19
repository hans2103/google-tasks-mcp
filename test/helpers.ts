import type { SecretName, SecretStore } from '../src/keychain.ts';

export class MemoryStore implements SecretStore {
  readonly values = new Map<SecretName, string>();
  constructor(values: Partial<Record<SecretName, string>> = {}) {
    for (const [name, value] of Object.entries(values)) this.values.set(name as SecretName, value);
  }
  async get(name: SecretName) { return this.values.get(name); }
  async set(name: SecretName, value: string) { this.values.set(name, value); }
  async delete(name: SecretName) { this.values.delete(name); }
}

export const CLIENT = JSON.stringify({ client_id: 'test-client', client_secret: 'geheim-client' });

export interface Call { method: string; url: URL; body: any; headers: Headers }

/** Nagebootste fetch die elk verzoek vastlegt. */
export function fakeFetch(handler: (call: Call, index: number) => Response) {
  const calls: Call[] = [];
  const fetchFn = (async (input: any, init: RequestInit = {}) => {
    const raw = init.body;
    const call: Call = {
      method: init.method ?? 'GET',
      url: new URL(String(input)),
      body: raw instanceof URLSearchParams ? Object.fromEntries(raw) : raw ? JSON.parse(String(raw)) : undefined,
      headers: new Headers(init.headers),
    };
    calls.push(call);
    return handler(call, calls.length - 1);
  }) as typeof fetch;
  return { fetchFn, calls };
}
