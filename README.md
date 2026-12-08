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

Kopieer bij de Worker **Domains & Routes** de productie-URL. Voeg `/trainer` toe en zet die vaste link in de PowerPoint. Bijvoorbeeld `https://deltalinqs-voorkennis-hf.<jouw-subdomein>.workers.dev/trainer`. Gebruik voor de QR en deelname overal dezelfde productie-URL.

## Gebruik in de training

1. Open de trainerlink en klik op **Start groepssessie**. Iedereen met de trainerlink kan een eigen sessie starten.
2. Toon de vierkante QR of klik **QR-code vergroten**. Deelnemers scannen de QR of openen de startpagina en vullen de sessiecode in. Ze krijgen automatisch een nummer en kunnen optioneel een voornaam invullen.
3. Bekijk in **Alle vragen** de aantallen beantwoord en de verdeling per keuze. Klik op een vraag voor de details. Open **Voortgang en antwoorden per deelnemer** voor alle keuzes per deelnemersnummer. Bij een volgordevraag telt de verdeling alleen de eerst gekozen stap.
4. Vink aan welke vragen je wilt bespreken en klik op **Start nabespreking**. De telefoons volgen de vragen die je doorloopt. Met **Toon goed antwoord** toon je de juiste keuze en uitleg. Bij een andere vraag is deze weer verborgen. **Verder oefenen** zet de sessie terug in invulstand.
5. Kies na afloop **Sessie afsluiten en wissen**. Sessiegegevens worden ook automatisch gewist na zes uur.

Open de trainerweergave bij een onbedoelde refresh op hetzelfde apparaat en in dezelfde browser om verder te gaan. Antwoorden tellen mee zodra de server ze heeft ontvangen. Na afronding zien deelnemers hun score. Elke juist gekozen optie levert één punt op, ook bij vragen met meerdere juiste opties. Een onjuiste keuze levert geen punt op. Een volgordevraag telt voor één punt als de volledige volgorde klopt. Het kennisbeeld telt volledig juiste en onjuiste antwoorden per vraag. De trainer ziet punten en percentages. Zodra alle aangemelde deelnemers klaar zijn, kan de trainer via **Kennisbeeld** bij alle vragen de neutrale aantallen juist en onjuist tonen of verbergen. De app vraagt geen e-mailadres. Het beheer en de resultaten van een sessie zijn gekoppeld aan de browser die de sessie heeft gestart. Deel de deelnemerslink of QR met de groep.

## Lokaal controleren

- `npm ci`
- `npm test`
- `npm run dev` en open de getoonde URL met `/trainer`. Test op dezelfde computer met een tweede browserprofiel of op een ander apparaat via een eigen HTTPS-omgeving.
- `npx wrangler deploy --dry-run` controleert bundeling en bindingen zonder te publiceren.

Naslag: [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) en [Durable Object-migraties](https://developers.cloudflare.com/durable-objects/reference/durable-objects-migrations/). De app bevat stofspecifieke bronnen onderaan. Het bedrijfsnoodplan van de locatie bepaalt de operationele alarm- en vluchtacties.
