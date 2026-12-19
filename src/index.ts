import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { KeychainStore } from './keychain.ts';
import { TokenProvider } from './oauth.ts';
import { createTasksServer } from './server.ts';
import { TasksApi } from './tasks-api.ts';

const api = new TasksApi(new TokenProvider(new KeychainStore()));
await createTasksServer(api).connect(new StdioServerTransport());
