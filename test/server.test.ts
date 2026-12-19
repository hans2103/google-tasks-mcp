import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { createTasksServer } from '../src/server.ts';
import { TasksApi } from '../src/tasks-api.ts';
import { type Call, fakeFetch } from './helpers.ts';

const TOOLS = ['add_task', 'complete_task', 'get_task', 'list_task_lists', 'list_tasks', 'update_task'];
const LISTS = { items: [{ id: 'L1', title: 'Mijn taken' }, { id: 'L2', title: 'Werk' }, { id: 'L3', title: 'Dubbel' }, { id: 'L4', title: 'Dubbel' }] };
const tokens = { get: async () => 'acc', invalidate: () => {} };

async function setup(handler: (call: Call) => Response) {
  const { fetchFn, calls } = fakeFetch((call) => (call.url.pathname.endsWith('/lists') ? Response.json(LISTS) : handler(call)));
  const server = createTasksServer(new TasksApi(tokens, fetchFn));
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args = {}) => {
    const reply: any = await client.callTool({ name, arguments: args });
    const text = reply.content[0].text as string;
    return { error: Boolean(reply.isError), text, data: reply.isError ? undefined : JSON.parse(text) };
  };
  return { call, calls, taskCalls: () => calls.filter((c) => !c.url.pathname.endsWith('/lists')) };
}

const echo = (call: Call) => Response.json({ id: 'T1', status: 'needsAction', ...call.body });

test('add_task: standaardlijst, notitie en datum', async () => {
  const { call, taskCalls } = await setup(echo);
  const reply = await call('add_task', { title: 'Bellen', notes: 'Zie https://example.com/draad', due: '2027-01-05' });
  const sent = taskCalls()[0]!;
  assert.equal(`${sent.method} ${sent.url.pathname}`, 'POST /tasks/v1/lists/L1/tasks');
  assert.deepEqual(sent.body, { title: 'Bellen', notes: 'Zie https://example.com/draad', due: '2027-01-05T00:00:00.000Z' });
  assert.equal(sent.headers.get('authorization'), 'Bearer acc');
  assert.equal(reply.data.task.due, '2027-01-05');
  assert.equal(reply.data.list.title, 'Mijn taken');
});

test('add_task: ongeldige invoer bereikt Google niet', async () => {
  const { call, taskCalls } = await setup(echo);
  for (const args of [{ title: 'x', due: '2027-02-30' }, { title: 'x', due: '2027-01-05T10:00:00Z' }, { title: ' ' }, { title: 'x', notes: 'a'.repeat(8193) }]) {
    assert.equal((await call('add_task', args)).error, true);
  }
  assert.equal(taskCalls().length, 0);
});

test('lijst kiezen: hoofdletters maken niet uit, onbekend en dubbel zijn fouten', async () => {
  const { call, taskCalls } = await setup(echo);
  assert.equal((await call('add_task', { title: 'x', list: 'werk' })).data.list.id, 'L2');
  assert.equal((await call('add_task', { title: 'x', list: 'L4' })).data.list.id, 'L4');
  assert.match((await call('add_task', { title: 'x', list: 'Weg' })).text, /bestaat niet.*"Mijn taken"/);
  assert.match((await call('add_task', { title: 'x', list: 'Dubbel' })).text, /meerdere.*L3, L4/);
  assert.equal(taskCalls().length, 2);
});

test('update_task: alleen opgegeven velden, null wist', async () => {
  const { call, taskCalls } = await setup(echo);
  await call('update_task', { task_id: 'T1', title: 'Nieuw' });
  await call('update_task', { task_id: 'T1', due: null, notes: null });
  assert.deepEqual(taskCalls().map((c) => [c.method, c.body]), [['PATCH', { title: 'Nieuw' }], ['PATCH', { notes: null, due: null }]]);
  assert.match((await call('update_task', { task_id: 'T1' })).text, /minstens/);
});

test('complete_task en get_task', async () => {
  const { call, taskCalls } = await setup(echo);
  assert.equal((await call('complete_task', { task_id: 'T1' })).data.task.status, 'completed');
  assert.equal((await call('get_task', { task_id: 'T1' })).data.task.id, 'T1');
  assert.deepEqual(taskCalls().map((c) => [c.method, c.body]), [['PATCH', { status: 'completed' }], ['GET', undefined]]);
});

test('list_tasks: alle pagina’s, limiet en voltooide taken', async () => {
  const page = (call: Call) => {
    const second = call.url.searchParams.get('pageToken') === 'p2';
    return Response.json(second ? { items: [{ id: 'c', status: 'needsAction' }] } : { items: [{ id: 'a', status: 'needsAction' }, { id: 'b', status: 'needsAction' }], nextPageToken: 'p2' });
  };
  const { call, taskCalls } = await setup(page);
  const all = (await call('list_tasks', { include_completed: true })).data;
  assert.deepEqual([all.tasks.map((t: any) => t.id), all.more], [['a', 'b', 'c'], false]);
  assert.equal(taskCalls()[0]!.url.searchParams.get('showHidden'), 'true');
  const some = (await call('list_tasks', { limit: 1 })).data;
  assert.deepEqual([some.tasks.length, some.more], [1, true]);
  assert.equal(taskCalls().at(-1)!.url.searchParams.get('showCompleted'), 'false');
});

test('fouten van Google komen leesbaar terug; 401 wordt één keer herhaald', async () => {
  const { call, taskCalls } = await setup(() => Response.json({ error: { message: 'Nee' } }, { status: 401 }));
  const reply = await call('get_task', { task_id: 'T1' });
  assert.match(reply.text, /HTTP 401\): Nee/);
  assert.equal(taskCalls().length, 2);
});

test('een mislukte POST wordt niet herhaald', async () => {
  const { call, taskCalls } = await setup(() => { throw new Error('netwerk'); });
  assert.match((await call('add_task', { title: 'x' })).text, /Controleer met list_tasks/);
  assert.equal(taskCalls().length, 1);
});

test('verwijderen en omwegen worden geweigerd voordat er iets verstuurd is', async () => {
  const { fetchFn, calls } = fakeFetch(() => Response.json({}));
  const api = new TasksApi(tokens, fetchFn);
  for (const [method, path] of [
    ['DELETE', 'lists/L1/tasks/T1'], ['DELETE', 'users/@me/lists/L1'], ['POST', 'lists/L1/clear'],
    ['POST', 'lists/L1/tasks/T1/move'], ['PATCH', 'users/@me/lists/L1'], ['PATCH', 'lists/L1/tasks/../../x'],
  ] as const) await assert.rejects(api.request(method, path), /niet toe/);
  await assert.rejects(api.getTask('L1', '..'), /niet toe/);
  await assert.rejects(api.getTask('L1', 'T1?x=1'), /niet toe/);
  assert.equal(calls.length, 0);
});

test('het echte proces start via stdio en biedt precies zes functies', async () => {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [new URL('../src/index.ts', import.meta.url).pathname] }));
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), TOOLS);
  await client.close();
});
