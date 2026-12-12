# PrivateCloud — prototyp

Interaktywny prototyp systemu chmury prywatnej (praca dyplomowa).
Frontend: React + Vite. Backend: Express + SQLite (Fazy 1–3).

## Development (lokalnie)

```bash
# Backend
cd backend
cp .env.example .env   # ustaw JWT_SECRET
npm install
npm run dev            # http://localhost:3000

# Frontend (osobny terminal)
cd ..
echo 'VITE_API_URL=http://localhost:3000' > .env
npm install
npm run dev            # http://localhost:5173
```

### Konta demo (seed)

| Email | Hasło | Rola |
|-------|-------|------|
| `jan@dom.local` | `demo1234` | user |
| `admin@cloud.local` | `admin1234` | admin |

Hasła są hashowane **Argon2id** (`argon2` w backendzie). Seed uruchamia się tylko przy pustej tabeli `users`.

### Testy automatyczne

Z katalogu głównego prototypu (Node.js 24 LTS, npm; testy nie wymagają `.env`,
resetu SQLite, Dockera ani uruchomienia deweloperskiej instancji):

```bash
npm ci
npm ci --prefix backend
npm run lint
npm test
npm run build
export PLAYWRIGHT_BROWSERS_PATH=0
npx playwright install --only-shell chromium
npm run test:e2e
```

W CI na Ubuntu instalacja przeglądarki ma dodatkową flagę `--with-deps`,
aby doinstalować biblioteki systemowe. Workflow `.github/workflows/test.yml`
uruchamia powyższe kontrole przy każdym `push`.

- **Vitest** (`backend/tests/`): `JWT-01`–`07` — poprawna tożsamość, brak nagłówka,
  zły schemat, pusty bearer, niepoprawny format, inny klucz i wygaśnięcie;
  `PERM-01`–`03` — brak użytkownika, użytkownik zwykły i administrator;
  `SHR-01`–`09` — format i różność dwóch tokenów, adres URL, link bez hasła,
  brak linku, wygaśnięcie, brakujące/błędne/poprawne hasło i uszkodzony skrót.
  Testy wywołują kod używany przez trasy API oraz prawdziwe `jsonwebtoken` i Argon2id.
  Nie otwierają bazy danych. Dwa różne tokeny nie stanowią dowodu losowości generatora.
- **Playwright** (`tests/e2e/`): `E2E-01` — logowanie użytkownika przez formularz,
  chroniona lista plików, odmowa dostępu do metryk (403), odtworzenie sesji po
  odświeżeniu i wylogowanie; `E2E-02` — błędne hasło (401) i brak sesji;
  `E2E-03` — logowanie administratora i rzeczywiste metryki (200).
  `E2E-04` — wysłanie testowego pliku, link z hasłem i dwudniowym TTL, sprawdzenie
  izolacji właściciela, pobranie
  w osobnym kontekście przeglądarki, sprawdzenie bajtów i licznika, unieważnienie (404).
  Lista obcego konta odpowiada 200 bez tego wpisu; próby utworzenia i usunięcia
  dla cudzego pliku/linku zwracają 404.

Playwright uruchamia Vite (`127.0.0.1:15173`) i rzeczywisty Express (`127.0.0.1:13071`).
Oba porty muszą być wolne; uruchomiona aplikacja nigdy nie jest używana przez testy.
Dla każdego przebiegu powstaje osobny katalog `node_modules/.privatecloud-e2e-*`:
baza, przesyłane pliki i trzy katalogi dysków z seeda. Klucz JWT jest losowany na
każdy przebieg. Po zakończeniu baza jest zamykana, a katalog usuwany.
Tryb `--repeat-each=2` (np. `npm run test:e2e -- --repeat-each=2`) pozwala powtórzyć
scenariusze. Testy obejmują Chromium bez interfejsu graficznego; nie sprawdzają
Firefoksa, WebKit, wdrożenia nginx/Docker ani fizycznych dysków.

Weryfikacja lokalna 11.12.2026: po instalacji z obu lockfile'ów na Linuksie
(Node.js 24.24.0, npm 11.21.3) lint i kompilacja zakończyły się powodzeniem,
Vitest 4.1.12: **19/19**, Playwright 1.66.0 z Chromium 160.0.8195.19: **4/4**.
Na Node.js 26.13.1 (npm 12.2.2) dwa kolejne wykonania czterech scenariuszy w jednym
przebiegu dały **8/8** bez ponawiania nieudanych testów. Są to wyniki lokalne,
nie raport z hostowanego GitHub Actions ani audyt bezpieczeństwa.

#### Reset bazy po zmianie algorytmu hashowania

Jeśli masz starą bazę ze skrótami bcrypt, logowanie nie zadziała. Usuń SQLite i zrestartuj backend (seed utworzy konta z Argon2id):

```bash
# lokalnie
rm -f backend/data/cloud.db backend/data/cloud.db-wal backend/data/cloud.db-shm
cd backend && npm run dev

# Docker
docker compose down
rm -f backend/data/cloud.db backend/data/cloud.db-wal backend/data/cloud.db-shm
docker compose up --build
```

Uwaga: reset usuwa też metadane plików/share’ów w SQLite (pliki na dysku w `storage/` zostają).

## Docker Compose (Faza 4)

Jedno polecenie — UI + API przez nginx na porcie **8080**:

```bash
cp .env.example .env          # ustaw JWT_SECRET
docker compose up --build
```

Otwórz http://localhost:8080

- `/` → React (SPA)
- `/api/*` → backend (proxy)
- `/health` → health check API

Persystencja: `./backend/data` (SQLite), `./storage/data` (pliki użytkowników).

Zatrzymanie: `Ctrl+C` lub `docker compose down`. Dane w wolumenach zostają.

Szczegóły: [DOCKER.md](./DOCKER.md).

## Mapowanie na przypadki użycia

| Ekran | UC |
|-------|-----|
| Logowanie | UC-LOG |
| Pliki | UC-FILE |
| Multimedia | UC-MEDIA |
| Synchronizacja | UC-SYNC |
| Udostępnianie | UC-SHR |
| Dashboard | UC-DASH |
| Pula dyskowa | UC-POOL |
