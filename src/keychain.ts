import { spawn } from 'node:child_process';

export type SecretName = 'oauth-client' | 'refresh-token';

export interface SecretStore {
  get(name: SecretName): Promise<string | undefined>;
  set(name: SecretName, value: string): Promise<void>;
  delete(name: SecretName): Promise<void>;
}

export interface CommandResult {
  code: number | null;
  stdout: string;
}
export type SecurityRunner = (args: string[], stdin?: string) => Promise<CommandResult>;

const NOT_FOUND = 44; // errSecItemNotFound, zoals `security` die als exitcode teruggeeft
const MAX_INTERACTIVE_LINE = 4000; // `security -i` kapt langere regels af

// stderr wordt bewust weggegooid: foutmeldingen mogen nooit een geheim bevatten.
const runSecurity: SecurityRunner = (args, stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/security', args, { stdio: ['pipe', 'pipe', 'ignore'] });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stdin.on('error', () => {});
    child.on('error', () => reject(new Error('De macOS-sleutelhanger is niet bereikbaar.')));
    child.on('close', (code) => resolve({ code, stdout }));
    child.stdin.end(stdin ?? '');
  });

export class KeychainStore implements SecretStore {
  readonly #service: string;
  readonly #run: SecurityRunner;

  constructor(service = 'google-tasks-mcp', run: SecurityRunner = runSecurity) {
    this.#service = service;
    this.#run = run;
  }

  async get(name: SecretName): Promise<string | undefined> {
    const result = await this.#run(['find-generic-password', '-s', this.#service, '-a', name, '-w']);
    if (result.code === NOT_FOUND) return undefined;
    if (result.code !== 0) {
      throw new Error(`De sleutelhanger gaf geen toegang (code ${result.code}). Is hij ontgrendeld?`);
    }
    return result.stdout.trimEnd();
  }

  async set(name: SecretName, value: string): Promise<void> {
    // Via stdin, zodat het geheim niet in de proceslijst (ps) staat.
    const hex = Buffer.from(value, 'utf8').toString('hex');
    const line = `add-generic-password -U -s ${this.#service} -a ${name} -X ${hex}\n`;
    if (line.length > MAX_INTERACTIVE_LINE) throw new Error('De waarde is te lang voor de sleutelhanger.');
    await this.#run(['-i'], line);
    // `security -i` meldt fouten niet betrouwbaar via de exitcode; teruglezen wel.
    if ((await this.get(name)) !== value) throw new Error('Opslaan in de sleutelhanger is mislukt.');
  }

  async delete(name: SecretName): Promise<void> {
    const result = await this.#run(['delete-generic-password', '-s', this.#service, '-a', name]);
    if (result.code !== 0 && result.code !== NOT_FOUND) {
      throw new Error(`Verwijderen uit de sleutelhanger is mislukt (code ${result.code}).`);
    }
  }
}
