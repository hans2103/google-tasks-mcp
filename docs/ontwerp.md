# Ontwerp (19 december 2026, goedgekeurd)

**Doel:** Claude, vooral de mailronde, kan taken lezen en toevoegen zonder open browser en zonder een server van een ander.

**Niet:** verwijderen, lijsten beheren, tijdstippen, het veld `deadline`, publiceren.

## Afwegingen

- **TypeScript met MCP SDK v2 (gekozen):** past bij de aanwezige Node-versie; Node voert TypeScript zelf uit, dus er is geen bouwstap.
- **Python met `mcp`:** kan ook, maar vraagt een nieuwere Python dan op de Mac staat.
- **Kant-en-klare server:** afgevallen, omdat die van een ander toegang krijgt tot het Google-account.

## Keuzes

- Google Personal mode: één gebruiker, geen verificatie en geen verval na 7 dagen zoals bij "Testing".
- `fetch` in plaats van een Google-bibliotheek: minder afhankelijkheden voor vijf soorten verzoeken.
- Een lijst van toegestane verzoeken in `tasks-api.ts`, omdat de scope ook verwijderen toestaat.
- Een onbekende of dubbele lijstnaam is een fout; de server kiest nooit zelf een andere lijst.
- Een mislukte toevoeging wordt niet automatisch herhaald, om dubbele taken te voorkomen.

## Bronnen

- https://developers.google.com/workspace/tasks/reference/rest/v1/tasks
- https://developers.google.com/identity/protocols/oauth2/native-app
- https://developers.google.com/identity/protocols/oauth2
- https://support.google.com/cloud/answer/15544987
- https://github.com/modelcontextprotocol/typescript-sdk
- https://code.claude.com/docs/en/desktop
