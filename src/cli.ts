import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { KeychainStore } from './keychain.ts';
import { login, logout, parseClientFile, TokenProvider } from './oauth.ts';
import { TasksApi } from './tasks-api.ts';

const store = new KeychainStore();

function openBrowser(url: string): void {
  console.log('Je browser wordt geopend om in te loggen bij Google. Ik wacht maximaal vijf minuten.');
  spawn('/usr/bin/open', [url], { stdio: 'ignore' }).on('error', () => {
    console.log(`Open deze link zelf:\n${url}`);
  });
}

async function status(): Promise<void> {
  const lists = await new TasksApi(new TokenProvider(store)).listTaskLists();
  console.log(`Ingelogd. Takenlijsten: ${lists.map((list) => list.title).join(', ')}`);
}

async function main([command, argument]: string[]): Promise<void> {
  switch (command) {
    case 'login':
      if (argument) {
        await store.set('oauth-client', JSON.stringify(parseClientFile(await readFile(argument, 'utf8'))));
        console.log(`Client opgeslagen in de sleutelhanger. Gooi dit bestand nu weg: ${argument}`);
      }
      await login({ store, openBrowser });
      return status();
    case 'status':
      return status();
    case 'logout':
      console.log((await logout(store)) ? 'Toegang ingetrokken en token gewist.' : 'Je was niet ingelogd.');
      if (argument === '--all') {
        await store.delete('oauth-client');
        console.log('OAuth-client uit de sleutelhanger gewist.');
      }
      return;
    default:
      throw new Error('Gebruik: login [pad naar client-JSON] | status | logout [--all]');
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Onbekende fout.');
  process.exitCode = 1;
}
