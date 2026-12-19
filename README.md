# google-tasks-mcp

Kleine, lokale MCP-server waarmee Claude taken in Google Tasks kan lezen, toevoegen, bijwerken en voltooien. De server draait via stdio op je eigen Mac. Verwijderen kan niet.

> Dit is een persoonlijk project, alleen voor macOS en zonder beloofde ondersteuning. Het is geen product van Google of Anthropic. Je maakt een eigen Google-project aan; je inloggegevens blijven op je Mac en worden alleen met Google gebruikt. De AI-app waarin je de server gebruikt, krijgt de taken te zien die je opvraagt.

## Functies

| Functie | Wat het doet | Invoer |
| --- | --- | --- |
| `list_task_lists` | Takenlijsten tonen | – |
| `list_tasks` | Taken in een lijst tonen | `list`, `include_completed`, `limit` |
| `get_task` | Eén taak lezen | `task_id`, `list` |
| `add_task` | Taak toevoegen | `title`, `notes`, `due`, `list` |
| `update_task` | Titel, notitie of datum wijzigen | `task_id`, `title`, `notes`, `due`, `list` |
| `complete_task` | Taak voltooien | `task_id`, `list` |

- `list` is een naam of id en is standaard `Mijn taken`.
- `due` is een datum (`JJJJ-MM-DD`). Een tijdstip kan niet; de Google Tasks API ondersteunt dat niet.
- Bij `update_task` blijven weggelaten velden staan. `null` wist `notes` of `due`.

## Installeren

Nodig: macOS en Node 24 of nieuwer.

1. Kloon deze repo naar `~/Development/Sites/google-tasks-mcp` (of pas het pad hieronder aan) en voer daar `npm ci` uit.
2. Open de [Personal mode-pagina van Google](https://console.cloud.google.com/auth/overview/personal) met het account waar je taken in staan. Alleen dat account kan straks inloggen.
3. Laat een nieuw project aanmaken en kies **Desktop app** als type.
4. Accepteer de voorwaarden, klik op **Continue** en daarna op **Download JSON**.
5. Open de [Tasks API](https://console.cloud.google.com/apis/library/tasks.googleapis.com), kies bovenin hetzelfde project en klik op **Enable**.
6. Voer `npm run login -- ~/Downloads/<bestand>.json` uit en geef in de browser toestemming.
7. Gooi het JSON-bestand weg en leeg de prullenmand. De gegevens staan nu in de sleutelhanger.

Registreren in Claude Code, voor alle projecten:

```bash
claude mcp add --transport stdio --scope user google-tasks -- /opt/homebrew/bin/node "$HOME/Development/Sites/google-tasks-mcp/src/index.ts"
```

Start daarna een nieuwe sessie. Volgens de documentatie van Claude laadt het Code-tabblad van de desktopapp deze registratie ook. Voor de gewone chat in de desktopapp is een vermelding onder `mcpServers` nodig in `~/Library/Application Support/Claude/claude_desktop_config.json`, met hetzelfde commando en volledige paden.

## Opnieuw inloggen

```bash
npm run login
```

Dat is nodig als je de toegang hebt ingetrokken of de server zes maanden niet hebt gebruikt. `npm run status` laat zien of de toegang werkt.

## Toegang intrekken

```bash
npm run logout
```

Dit trekt de toegang bij Google in en wist het token uit de sleutelhanger. Met `npm run logout -- --all` verdwijnen ook de clientgegevens. Intrekken kan ook via [je Google-account](https://myaccount.google.com/connections).

Helemaal opruimen: voer `claude mcp remove --scope user google-tasks` uit en verwijder het project in de Google Cloud Console.

## Veiligheid

- De scope is `https://www.googleapis.com/auth/tasks`. Een kleinere scope met schrijfrechten bestaat niet. De scope staat ook verwijderen toe; de server laat alleen de verzoeken door die de zes functies nodig hebben.
- Clientgegevens en refresh token staan in de macOS-sleutelhanger onder `google-tasks-mcp`. Access tokens staan alleen in het geheugen. De server logt niets.
- De gegevens worden opgeslagen met het macOS-programma `security`. Andere programma's onder jouw macOS-account kunnen ze via dat programma mogelijk ook opvragen.
- Alleen tijdens het inloggen luistert er een tijdelijke callback, uitsluitend op `127.0.0.1`.

## Ontwikkelen

```bash
npm test
npm run typecheck
```

De tests gebruiken geen Google-account en raken de sleutelhanger niet aan.

## Licentie

[MIT](LICENSE)
