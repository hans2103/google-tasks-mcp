import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import type { TasksApi } from './tasks-api.ts';

export const DEFAULT_LIST = 'Mijn taken';

const list = z.string().min(1).default(DEFAULT_LIST).describe(`Naam of id van de takenlijst. Standaard "${DEFAULT_LIST}".`);
const taskId = z.string().min(1).describe('Id van de taak, uit list_tasks of add_task.');
const title = z.string().trim().min(1).max(1024);
const notes = z.string().max(8192);
const due = z.iso.date();
const DUE_HELP = 'Geplande datum als JJJJ-MM-DD. Een tijdstip kan niet: de Google Tasks API ondersteunt alleen een datum.';

const readOnly = { readOnlyHint: true, openWorldHint: true };

function result(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

export function createTasksServer(api: TasksApi): McpServer {
  const server = new McpServer({ name: 'google-tasks', version: '1.0.0' });

  server.registerTool(
    'list_task_lists',
    { title: 'Takenlijsten tonen', description: 'Toont alle takenlijsten in Google Tasks.', inputSchema: z.object({}), annotations: readOnly },
    async () => result({ lists: await api.listTaskLists() }),
  );

  server.registerTool(
    'list_tasks',
    {
      title: 'Taken tonen',
      description: 'Toont de taken in een lijst van Google Tasks. Open taken, tenzij include_completed aan staat.',
      inputSchema: z.object({
        list,
        include_completed: z.boolean().default(false).describe('Ook voltooide taken tonen.'),
        limit: z.int().min(1).max(1000).default(100).describe('Maximum aantal taken. "more" in het antwoord zegt of er meer zijn.'),
      }),
      annotations: readOnly,
    },
    async (input) => {
      const target = await api.resolveList(input.list);
      const found = await api.listTasks(target.id, { includeCompleted: input.include_completed, limit: input.limit });
      return result({ list: target, ...found });
    },
  );

  server.registerTool(
    'get_task',
    {
      title: 'Taak lezen',
      description: 'Leest één taak uit Google Tasks, bijvoorbeeld om een wijziging te controleren.',
      inputSchema: z.object({ task_id: taskId, list }),
      annotations: readOnly,
    },
    async (input) => {
      const target = await api.resolveList(input.list);
      return result({ list: target, task: await api.getTask(target.id, input.task_id) });
    },
  );

  server.registerTool(
    'add_task',
    {
      title: 'Taak toevoegen',
      description: 'Voegt een taak toe aan Google Tasks. Elke aanroep maakt een nieuwe taak, ook als de titel al bestaat.',
      inputSchema: z.object({
        title: title.describe('Korte titel.'),
        notes: notes.optional().describe('Uitleg als platte tekst; links als volledige URL.'),
        due: due.optional().describe(DUE_HELP),
        list,
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ list: name, ...fields }) => {
      const target = await api.resolveList(name);
      return result({ list: target, task: await api.addTask(target.id, fields) });
    },
  );

  server.registerTool(
    'update_task',
    {
      title: 'Taak bijwerken',
      description: 'Wijzigt titel, notitie of datum van een taak. Weggelaten velden blijven staan; null wist notitie of datum. De notitie wordt in zijn geheel vervangen.',
      inputSchema: z.object({
        task_id: taskId,
        title: title.optional().describe('Nieuwe titel.'),
        notes: notes.nullable().optional().describe('Nieuwe notitie, of null om te wissen.'),
        due: due.nullable().optional().describe(`${DUE_HELP} Of null om te wissen.`),
        list,
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ list: name, task_id, ...fields }) => {
      if (Object.values(fields).every((value) => value === undefined)) {
        throw new Error('Geef minstens een titel, notitie of datum om te wijzigen.');
      }
      const target = await api.resolveList(name);
      return result({ list: target, task: await api.updateTask(target.id, task_id, fields) });
    },
  );

  server.registerTool(
    'complete_task',
    {
      title: 'Taak voltooien',
      description: 'Markeert een taak in Google Tasks als voltooid.',
      inputSchema: z.object({ task_id: taskId, list }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (input) => {
      const target = await api.resolveList(input.list);
      return result({ list: target, task: await api.completeTask(target.id, input.task_id) });
    },
  );

  return server;
}
