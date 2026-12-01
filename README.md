# DT&S Voorkennischeck HF

Acht vragen voor de start van de licentiehoudertraining. Basis en verdieping wisselen elkaar af. De app bevat meerkeuzevragen, een meervoudige keuze en een volgordevraag met tikknoppen.

## Publiceren via Cloudflare Workers

Maak in Cloudflare een Worker vanuit dit GitHub-repository via **Workers & Pages → Create → Import a repository**.

| Instelling | Waarde |
| --- | --- |
| Productietak | `main` |
| Worker-naam | `deltalinqs-voorkennis-hf` |
| Root directory | Hoofdmap |
| Build command | Leeg |
| Deploy command | `npm run deploy` |
| Node | 22 of hoger, bijvoorbeeld Build variable `NODE_VERSION=22` |

De Worker levert de bestanden uit `public/` en verwerkt de API-aanvragen. De eerste publicatie maakt via `wrangler.toml` automatisch de SQLite Durable Object-binding `ROOMS` aan. Er is geen afzonderlijke database of externe QR-dienst nodig.

Stel na de eerste deployment bij **Settings → Variables and Secrets** het Worker-secret `TRAINER_CODE` in met een unieke, willekeurige waarde van minstens 12 tekens (aanbevolen 20 of langer). Deel de code uitsluitend met bevoegde trainers. Gebruik geen buildvariabele voor dit secret. Via de CLI kan dit na de eerste deploy met `npx wrangler secret put TRAINER_CODE`.

Kopieer bij de Worker **Domains & Routes** de productie-URL. Voeg `/trainer` toe en zet die vaste link in de PowerPoint. Bijvoorbeeld `https://deltalinqs-voorkennis-hf.<jouw-subdomein>.workers.dev/trainer`. Gebruik voor de QR en deelname overal dezelfde productie-URL.

## Gebruik in de training

1. Open de trainerlink, voer de trainercode in en start een groepssessie.
2. Toon de vierkante QR of klik **QR-code vergroten**. Deelnemers scannen de QR of openen de startpagina en vullen de sessiecode in. Ze krijgen automatisch een nummer.
3. Bekijk tijdens het invullen de voortgang, de antwoordverdeling per vraag en de antwoorden per deelnemersnummer. Bij de volgordevraag toont de verdeling per optie hoe vaak deze als eerste stap is gekozen. De volledige gekozen volgorde staat bij de deelnemer.
4. Klik op **Start nabespreking**. De telefoons volgen de vraag die je selecteert. Met **Toon goed antwoord** toon je de juiste keuze en uitleg. Bij een andere vraag is deze weer verborgen. **Verder oefenen** zet de sessie terug in invulstand.
5. Kies na afloop **Sessie afsluiten en wissen**. Sessiegegevens worden ook automatisch gewist na zes uur.

Open de trainerweergave bij een onbedoelde refresh op hetzelfde apparaat en in dezelfde browser om verder te gaan. Antwoorden tellen mee zodra de server ze heeft ontvangen. De apps vragen geen deelnemersnamen of e-mailadressen. Trainercode en trainersessie zijn verschillende gegevens. Deel de deelnemerslink of QR met de groep.

## Lokaal controleren

- `npm ci`
- `npm test`
- Maak een lokaal, genegeerd bestand `.dev.vars` met `TRAINER_CODE=zelfgekozen-lokale-testcode`.
- `npm run dev` en open de getoonde URL met `/trainer`. Test op dezelfde computer met een tweede browserprofiel of op een ander apparaat via een eigen HTTPS-omgeving.
- `npx wrangler deploy --dry-run` controleert bundeling en bindingen zonder te publiceren.

Naslag: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) en [Durable Object-migraties](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/). De app bevat stofspecifieke bronnen onderaan. Het bedrijfsnoodplan van de locatie bepaalt de operationele alarm- en vluchtacties.
