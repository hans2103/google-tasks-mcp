import type { AccessTokens } from './oauth.ts';

const BASE = 'https://tasks.googleapis.com/tasks/v1/';
const TIMEOUT_MS = 30_000;
const PAGE_SIZE = 100;

// De scope staat verwijderen toe, deze server niet: alles buiten deze lijst wordt geweigerd.
const ID = '[A-Za-z0-9_@=-]+';
const ALLOWED: ReadonlyArray<readonly [string, RegExp]> = [
  ['GET', /^users\/@me\/lists$/],
  ['GET', new RegExp(`^lists/${ID}/tasks$`)],
  ['GET', new RegExp(`^lists/${ID}/tasks/${ID}$`)],
  ['POST', new RegExp(`^lists/${ID}/tasks$`)],
  ['PATCH', new RegExp(`^lists/${ID}/tasks/${ID}$`)],
];

export interface TaskList {
  id: string;
  title: string;
}

export interface Task {
  id: string;
  title: string;
  notes?: string;
  /** Alleen een datum: de API kent geen tijdstip. */
  due?: string;
  status: string;
  completed?: string;
  parent?: string;
  url?: string;
}

/** null wist een veld, undefined laat het ongemoeid. */
export interface TaskFields {
  title?: string | undefined;
  notes?: string | null | undefined;
  due?: string | null | undefined;
}

function toTask(raw: any): Task {
  return {
    id: raw.id,
    title: raw.title ?? '',
    status: raw.status,
    ...(raw.notes && { notes: raw.notes }),
    ...(raw.due && { due: raw.due.slice(0, 10) }),
    ...(raw.completed && { completed: raw.completed }),
    ...(raw.parent && { parent: raw.parent }),
    ...(raw.webViewLink && { url: raw.webViewLink }),
  };
}

function toBody(fields: TaskFields): Record<string, string | null> {
  return {
    ...(fields.title !== undefined && { title: fields.title }),
    ...(fields.notes !== undefined && { notes: fields.notes }),
    ...(fields.due !== undefined && { due: fields.due === null ? null : `${fields.due}T00:00:00.000Z` }),
  };
}

export class TasksApi {
  readonly #tokens: AccessTokens;
  readonly #fetch: typeof fetch;

  constructor(tokens: AccessTokens, fetchFn: typeof fetch = fetch) {
    this.#tokens = tokens;
    this.#fetch = fetchFn;
  }

  async request(method: string, path: string, options: { query?: Record<string, string>; body?: object } = {}): Promise<any> {
    if (!ALLOWED.some(([m, pattern]) => m === method && pattern.test(path))) {
      throw new Error('Deze bewerking staat de server niet toe.');
    }
    const url = new URL(path, BASE);
    url.search = new URLSearchParams(options.query).toString();

    let response = await this.#send(method, url, options.body);
    if (response.status === 401) {
      // Bij 401 is er niets uitgevoerd, dus een tweede poging kan geen dubbele taak opleveren.
      this.#tokens.invalidate();
      response = await this.#send(method, url, options.body);
    }
    const data: any = await response.json().catch(() => undefined);
    if (!response.ok) {
      const message = data?.error?.message;
      throw new Error(`Google Tasks gaf een fout (HTTP ${response.status})${typeof message === 'string' ? `: ${message}` : '.'}`);
    }
    if (data === undefined) throw new Error('Google Tasks gaf een onleesbaar antwoord.');
    return data;
  }

  async #send(method: string, url: URL, body?: object): Promise<Response> {
    const token = await this.#tokens.get();
    try {
      return await this.#fetch(url, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) },
        ...(body && { body: JSON.stringify(body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new Error(
        method === 'GET'
          ? 'Google Tasks is niet bereikbaar.'
          : 'Geen antwoord van Google Tasks. Controleer met list_tasks of de wijziging is doorgevoerd voordat je het opnieuw probeert.',
      );
    }
  }

  async listTaskLists(): Promise<TaskList[]> {
    const lists: TaskList[] = [];
    let pageToken: string | undefined;
    do {
      const data = await this.request('GET', 'users/@me/lists', {
        query: { maxResults: String(PAGE_SIZE), ...(pageToken && { pageToken }) },
      });
      for (const item of data.items ?? []) lists.push({ id: item.id, title: item.title });
      pageToken = data.nextPageToken;
    } while (pageToken);
    return lists;
  }

  /** Zoekt een lijst op id of naam. Gokt nooit: onbekend of dubbelzinnig is een fout. */
  async resolveList(nameOrId: string): Promise<TaskList> {
    const lists = await this.listTaskLists();
    const byId = lists.find((list) => list.id === nameOrId);
    if (byId) return byId;
    const exact = lists.filter((list) => list.title === nameOrId);
    const matches = exact.length
      ? exact
      : lists.filter((list) => list.title.toLowerCase() === nameOrId.trim().toLowerCase());
    if (matches.length === 1) return matches[0]!;
    if (matches.length > 1) {
      throw new Error(`Er zijn meerdere lijsten met de naam "${nameOrId}". Gebruik een id: ${matches.map((l) => l.id).join(', ')}`);
    }
    throw new Error(`Lijst "${nameOrId}" bestaat niet. Beschikbaar: ${lists.map((l) => `"${l.title}"`).join(', ') || 'geen'}`);
  }

  async listTasks(listId: string, options: { includeCompleted: boolean; limit: number }): Promise<{ tasks: Task[]; more: boolean }> {
    const tasks: Task[] = [];
    let pageToken: string | undefined;
    do {
      const data = await this.request('GET', `lists/${listId}/tasks`, {
        query: {
          maxResults: String(PAGE_SIZE),
          showAssigned: 'true',
          showCompleted: String(options.includeCompleted),
          // Taken die in de app zijn afgevinkt, geeft Google alleen terug met showHidden.
          showHidden: String(options.includeCompleted),
          ...(pageToken && { pageToken }),
        },
      });
      tasks.push(...(data.items ?? []).map(toTask));
      pageToken = data.nextPageToken;
    } while (pageToken && tasks.length < options.limit);
    return { tasks: tasks.slice(0, options.limit), more: pageToken !== undefined || tasks.length > options.limit };
  }

  async getTask(listId: string, taskId: string): Promise<Task> {
    return toTask(await this.request('GET', `lists/${listId}/tasks/${taskId}`));
  }

  async addTask(listId: string, fields: TaskFields): Promise<Task> {
    return toTask(await this.request('POST', `lists/${listId}/tasks`, { body: toBody(fields) }));
  }

  async updateTask(listId: string, taskId: string, fields: TaskFields): Promise<Task> {
    return toTask(await this.request('PATCH', `lists/${listId}/tasks/${taskId}`, { body: toBody(fields) }));
  }

  async completeTask(listId: string, taskId: string): Promise<Task> {
    return toTask(await this.request('PATCH', `lists/${listId}/tasks/${taskId}`, { body: { status: 'completed' } }));
  }
}
