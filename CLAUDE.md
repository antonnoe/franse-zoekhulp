# CLAUDE.md

## eerst kijken of een andere sessie bezig is

Vóór elk werk in deze repo (bouwen, keuren, pushen), ook als de vraag alleen "status" is:

1. `git fetch --depth 5 origin '+refs/heads/*:refs/remotes/origin/*'`, dan `git for-each-ref --sort=-committerdate refs/remotes/origin --format='%(committerdate:iso) %(refname:short)' | head` en `git log origin/main --since=24.hours --format='%h %ci %s %(trailers:key=Claude-Session,valueonly)'`.
2. Staan er in de afgelopen 24 uur commits van een andere sessie (een andere Claude-Session-link dan de jouwe), op main of op een tak, doe dan niets en meld Anton eerst welke sessie het werk leidt, met de link. Oude takken zonder recente commits, merge-commits van Anton en geautomatiseerde commits (cron, bots, dependabot) tellen niet mee.
3. Een vraag of "status" is geen opdracht om te bouwen.

Aanleiding: op 9-12-2026 bouwden twee chats tegelijk aan recht-infofrankrijk en maakten elkaars werk kapot. Deze regel geldt voor elke sessie, in of buiten een claude.ai-project.


Repo: franse-zoekhulp

## Wat dit is

Franse Zoekhulp, "Mijn woonplan Frankrijk", voor Infofrankrijk: een woonroute in zeven stappen (plaatsverkenning, woningwensen, Zoekhulp, handmatige vergelijking, werkchecklist, aankoopvoortgang, klussen) met regioverkenning op officiële gegevens. Versie 1.0 zonder AI. De bestaande Sites-test blijft onaangeroerd.

## Live adres

De ingang voor gebruikers is Infofrankrijk.com, zoals bij de andere tools: ingebed op een pagina daar. Die pagina bestaat nog niet (gemeten 16-12-2026, 285 berichten en 20 pagina's). https://franse-zoekhulp.vercel.app/ is alleen het technische adres voor bouwen en controleren: nooit aan gebruikers geven en er nooit naar linken. De tool staat voorlopig op noindex (`robots` in `app/layout.tsx`).

## Opbouw

- `app/`: layout.tsx, page.tsx, globals.css; API-routes `app/api/nearby`, `places`, `regions`, `travel`
- `components/`: region-explorer.tsx, woonplan.tsx
- `lib/`: assessment, cloud (Supabase), geography, model, portals, public-data, region-contract, region-engine, resources
- `data/`: density.json (INSEE-dichtheid) en region-data.json (BPE-voorzieningen) en climate-data.json (klimaat per gemeente), vernieuwd door scripts
- `peil/waarden.json`: kopie uit Peil; bepaalt welke klimaatbestanden de bron zijn
- `scripts/`: import-density.py en import-region-data.py (Python, openpyxl), import-climate.py (alleen standaard-Python)
- `supabase/migrations/20261013_woonplannen.sql`: tabel woonplannen met RLS
- `tests/`: api, regions en woonplan tests met fixtures
- `docs/`: beoordelingsmatrix.md, koppelingen.md, regioverkenning.md

## Techniek

Next.js 16 (App Router, build met `next build --webpack`), React 19, TypeScript, Zod, `@supabase/supabase-js`. Node 22 of hoger. Scripts: `npm run dev`, `build`, `start`, `typecheck`, `test` (node:test met tsx). Fonts Poppins en Mulish, hoofdkleur #800000.

## Externe diensten en namen van omgevingsvariabelen

- Vercel (hosting), Supabase (optionele login met inloglink en cloudbewaring met RLS), API Géo, IGN (routes en omgeving), INSEE (dichtheid en BPE), links naar Infofrankrijk-dossiers en de internetcheck (https://internetverbinding.vercel.app/)
- Variabelen, alle optioneel en publiek: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_IF_CHECKLIST_URL`, `NEXT_PUBLIC_IF_AANKOOP_URL`
- Geen service-role key in de browser of repository

## Hoe het live gaat

Import van de GitHub-repo in Vercel als Next.js, repository-root, Node 22.x, standaard buildinstellingen. Wijzigingen aan de variabelen alleen via Vercel, daarna redeploy. GitHub Actions: `ci.yml` (typecheck, tests en productiebuild bij push en pull request), `refresh-density.yml` en `refresh-regions.yml` (alleen handmatig, downloaden het officiële werkboek, controleren het schema en bewaren een snapshot in `data/`). `refresh-climate.yml` draait elke maand en handmatig: bij een fout of een grote verschuiving blijft de bestaande kopie staan.

## Regels en besluiten

Bron: README.md en docs/.

- Bekende en onbekende gegevens apart; harde eisen worden niet afgezwakt tot voorkeuren.
- Geen scraping, achtergrondagent of AI-verwerking: advertenties worden alleen handmatig ingevoerd. Online gegevens worden pas verzonden bij een expliciete login- of bewaarhandeling.
- Geen automatische bewaring: de gebruiker klikt op Bewaar. De opslag op het apparaat is niet geschikt als enige reservekopie.
- Profielen en dossiers hebben een eigen, versieerbaar JSON-formaat dat buiten de app bruikbaar blijft.
- Geen totale leefkwaliteitsscore en geen ranglijst: de regioverkenner biedt startpunten voor onderzoek. Zorgtoegang, winteropening, internet op adres en andere ontbrekende criteria tellen niet als bewezen match (docs/regioverkenning.md).
- Elke databron-adapter levert meetwaarde, eenheid, bron-URL, actualisatiedatum, controledatum, geografisch niveau en ontbrekende gegevens. Gemeentecentra worden nooit ongemerkt woningadressen. Geen generieke regio-uitsluitingen op één departementgemiddelde (docs/beoordelingsmatrix.md).
- Betaalde toegang pas bouwen na server-side verificatie via de IF-membershipplugin, een verborgen knop of lokaal premiumveld is geen beveiliging (docs/koppelingen.md).
- De Supabase-login is geen IF-abonnementscontrole. V1 is voorlopig vrij toegankelijk.
- Een eventuele latere AI-laag komt in een adapter zonder leveranciersafhankelijkheid, beoordeling blijft in vaste regels (docs/koppelingen.md).
- Klimaat (16-12-2026, akkoord Anton): altijd zichtbaar per plaats, als projectie en "in beoordeling" gelabeld. De hittevoorkeur telt mee in de volgorde, er valt nooit een plaats op af. De grens van 4 zeer hete dagen in 2050 is redactioneel (middelste waarde van alle gemeenten).
- Nog niet aangesloten: FINESS, DVF, Géorisques, NL/BE-reistijden, abonnementstoegang en AI.

Laatst nagelopen: 5 november 2026
