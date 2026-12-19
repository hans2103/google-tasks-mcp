import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KeychainStore, type SecurityRunner } from '../src/keychain.ts';

test('geheim gaat via stdin en nooit via de argumenten', async () => {
  const seen: { args: string[]; stdin?: string | undefined }[] = [];
  const run: SecurityRunner = async (args, stdin) => {
    seen.push({ args, stdin });
    return { code: 0, stdout: args[0] === '-i' ? '' : 'top "geheim"\n' };
  };
  await new KeychainStore('svc', run).set('refresh-token', 'top "geheim"');
  assert.deepEqual(seen[0]!.args, ['-i']);
  assert.match(seen[0]!.stdin!, new RegExp(Buffer.from('top "geheim"').toString('hex')));
  assert.ok(!JSON.stringify(seen.map((s) => s.args)).includes('geheim'));
});

test('mislukt opslaan wordt gemeld zonder het geheim', async () => {
  const store = new KeychainStore('svc', async () => ({ code: 44, stdout: '' }));
  await assert.rejects(store.set('refresh-token', 'geheim'), (e: Error) => /mislukt/.test(e.message) && !e.message.includes('geheim'));
});

test('ontbrekend is undefined, geweigerd is een fout', async () => {
  assert.equal(await new KeychainStore('svc', async () => ({ code: 44, stdout: '' })).get('refresh-token'), undefined);
  await assert.rejects(new KeychainStore('svc', async () => ({ code: 51, stdout: '' })).get('refresh-token'), /code 51/);
});
