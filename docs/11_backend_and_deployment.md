# 11. Backend, hosting and GitHub workflow

## 11.1 What runs where

GitHub holds the code, runs the tests and builds the container image. It **cannot run the server or the database**: GitHub Pages serves static files only. The backend therefore runs as a Docker container on any host (a cloud service for the pilot, a Ministry of Health server later), and GitHub deploys to it.

```mermaid
flowchart LR
  DEV[Development changes] -->|git push| GH[GitHub repository]
  GH --> CI[GitHub Actions CI<br/>unit · API · browser tests]
  CI --> IMG[Container image<br/>ghcr.io/&lt;owner&gt;/&lt;repo&gt;]
  IMG --> HOST[Any Docker host<br/>Render · Railway · VPS · MoH server]
  HOST --- DB[(PostgreSQL)]
  GH -. optional .-> PAGES[GitHub Pages<br/>web app only]
  PAGES -->|HTTPS API calls| HOST
  USERS[Health workers · RECOs · surveillance] --> HOST
```

The API container also serves the web app, so **one deployment is enough**. GitHub Pages is only needed if you want the app on a `github.io` address.

## 11.2 Data rule for this version: synthetic data only

- The server runs only in `DATA_MODE=synthetic`. It refuses to start in any other mode, labels every response (`X-BDBV-Data-Mode: synthetic`), stores `synthetic: true` on every record, and the app shows a "PILOT SERVER - synthetic data only" banner.
- **Do not enter real patient, contact or reporter data.** Real data need, at minimum: MoH approval and hosting approved by the MoH/DSNIS, a data-protection impact assessment, data-sharing and processing agreements, encrypted backups and a restore test, server hardening and a penetration test, real user management (provisioning, password policy, 2FA), and a legal basis for retention (see §11.7).

## 11.3 Components (`backend/`)

| Part | What it does |
|---|---|
| `src/app.js` | REST API `/api/v1`: login, sync, records, identifiers, public rumours, config, audit, history. Security headers (CSP, nosniff, frame-deny, HSTS behind HTTPS), CORS limited to `ALLOWED_ORIGINS`, request size limit, rate limits on login and public reports |
| `src/permissions.js` | Server-side permission matrix: who reads which records (facility, zone, ownership scoping in SQL), who writes what, protected transitions (lab results, confirmation, verification stages, referral fields), and redaction of names and phone numbers by role |
| `src/auth.js` | bcrypt password hashes, signed tokens (12 h), account re-checked on every request (deactivation takes effect at once) |
| `src/shared.js` | Reuses the app's scoring engine and rule set: **the server recomputes every triage score** and ignores the client's value. Also runs the app's synthetic-data generator headless |
| `src/schema.sql` | PostgreSQL: `records` (JSON documents + scope columns + version), `record_history` (every previous version), `audit_log` (**append-only, enforced by database triggers**), `users`, `config` |
| `src/seed.js` | Demo accounts (one per role) and synthetic data |

**Sync model (offline-first).** The app keeps working offline. When connected it sends unsynchronised records and pulls changes since its last sync. Every record carries a version number: if someone else changed a record first, the server refuses the stale copy and the app takes the server's version (reported to the user). Records refused for permission reasons are flagged and not retried.

**Personal data.** Only clinical staff of the facility receive patient names. Surveillance roles receive pseudonymised records and can reveal names only through `/api/v1/identifiers`, with a written reason logged on the server; revealed names are used for the export and not stored on the device. Anonymous public reports keep no phone number.

### Demo accounts

| Username | Role | Scope |
|---|---|---|
| `reco.aru` | RECO | own reports |
| `nurse.aru` | Health worker | CS Aru 1 (demo) |
| `clinician.aru` | Clinician | CS Aru 1 (demo) |
| `surveillance` | Surveillance officer | all, pseudonymised |
| `lab` | Laboratory | samples, enters results; cases pseudonymised |
| `labmgr` | Laboratory manager | approves and releases results; cases pseudonymised |
| `head.aru` | Facility head | CS Aru 1, no names |
| `zone.aru` | HZ surveillance officer | health zone Aru |
| `admin.ph` | Prov./national administrator | aggregate views |
| `sysadmin` | System administrator | configuration, audit |

Passwords: the value of `SEED_USER_PASSWORD`, or, if it is empty, a random password per account printed **once** in the server log at first start.

## 11.4 Run it on your computer

Requires Docker Desktop (or Docker Engine with Compose).

```bash
cp .env.example .env
```

Edit `.env`: set `POSTGRES_PASSWORD`, `JWT_SECRET` (32+ characters, e.g. from `openssl rand -base64 48`) and `SEED_USER_PASSWORD`. Then:

```bash
docker compose up -d
```

Open http://localhost:8080. The sign-in screen asks for a username and password: use a demo account from §11.3 with the `SEED_USER_PASSWORD` you set. The public report form is available from the same screen without an account. Stop with:

```bash
docker compose down
```

## 11.5 Host it (choose one)

**A. Render.com (blueprint in the repository, quickest).**
1. Create a Render account and connect GitHub.
2. *New > Blueprint*, then select this repository. `render.yaml` creates the API service and a PostgreSQL database.
3. When asked, set `SEED_USER_PASSWORD`. Leave `ALLOWED_ORIGINS` empty unless you use GitHub Pages.
4. Open the service URL. Each push to `main` redeploys.

The free tier sleeps when idle, and Render's free databases expire after a period; check Render's current terms.

**B. Any server with Docker (VPS, Ministry server, Railway, Fly.io…).**
- Run `docker compose up -d` on the server with a `.env` (as in §11.4), behind HTTPS (e.g. Caddy or nginx with a certificate) and `TRUST_PROXY=true`.
- Or run the image built by CI, `ghcr.io/<owner>/<repo>:latest`, with a managed PostgreSQL: set `DATABASE_URL`, `JWT_SECRET`, `SEED_DEMO`, `SEED_USER_PASSWORD`.

**C. Optional: web app on GitHub Pages.**
1. Settings > Pages > Source: *GitHub Actions*.
2. Settings > Secrets and variables > Actions > *Variables*: set `BDBV_API_URL` to your API address (from A or B).
3. On the API, set `ALLOWED_ORIGINS=https://<owner>.github.io`.
4. Push to `main`, or run the *Publish app to GitHub Pages* workflow by hand.

### Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string (add `?sslmode=require` for managed databases that need TLS) |
| `JWT_SECRET` | yes | Token signing secret, 32+ characters. Keep it secret; changing it signs everyone out |
| `DATA_MODE` | no | Must be `synthetic` (the only supported value) |
| `SEED_DEMO` | no | `true`: create the demo accounts on first start |
| `SEED_DEMO_DATA` | no | `true`: add synthetic records. Anything else (the Render setting is `false`): the system starts empty, and records marked as demonstration are removed at each start. Records entered by people are never removed |
| `SEED_USER_PASSWORD` | no | Password for all demo accounts (otherwise random, printed once) |
| `ALLOWED_ORIGINS` | no | Comma-separated origins allowed to call the API from a browser (e.g. GitHub Pages) |
| `TRUST_PROXY` | no | `true` behind a reverse proxy / platform load balancer |
| `PORT` | no | Default 8080 |
| `TOKEN_TTL` | no | Token lifetime, default `12h` |
| `ANTHROPIC_API_KEY` | no | Key for the AI suggestions (Anthropic API). Without it AI is unavailable. With it, AI is on for the testing phase; the system administrator can switch it off in Configuration. Add it as a secret in the host's settings; never commit it (steps in §11.5e) |
| `AI_MODEL` | no | Model for the AI suggestions, default `claude-opus-5-5` |
| `AI_PROVIDER` | no | `gemini` to use Google Gemini, `anthropic` for Claude, `mock` only for tests. Without it, an Anthropic key is used if present, otherwise a Gemini key |
| `GEMINI_API_KEY` | no | Key for Google Gemini (from Google AI Studio). Secret: add it in the host's settings, never commit it |
| `GEMINI_MODEL` | no | Gemini model, default `gemini-flash-latest` (Google's alias for its current Flash model) |
| `RESET_DEMO_PASSWORDS` | no | `true` for one start: sets every demo account's password to `SEED_USER_PASSWORD` (8+ characters), logged in the audit log. Set it back to `false` afterwards |

### If the site does not open or sign-in fails (Render)

- **The page takes a long time or shows "waking up".** On the free plan the service sleeps after about 15 minutes without visits. The first visit after that wakes it, which can take about a minute. Wait and reload. A paid instance does not sleep.
- **"Wrong username or password".** Demo accounts receive their password only on the very first start. If `SEED_USER_PASSWORD` was empty then, each account got a random password that was printed once in that first deploy's log (Render > the service > *Logs*, search for "Demo accounts created"). Changing `SEED_USER_PASSWORD` later does not change existing accounts. To set them: in Render > *Environment*, give `SEED_USER_PASSWORD` a value of 8+ characters and set `RESET_DEMO_PASSWORDS` to `true`, save (Render redeploys), sign in, then set `RESET_DEMO_PASSWORDS` back to `false`.
- **Usernames** are listed in §11.3 (for example `surveillance`, `nurse.aru`, `admin.ph`).
- **A phone still shows the previous version after a deploy.** Check first that the deploy has finished (Render > the service > *Events*); if automatic deploys are off, use *Manual Deploy > Deploy latest commit*. The version number is shown at the bottom of every page (for example "Version v14"). The server tells each page which build it is running (`/config.js`), app files are sent with `Cache-Control: no-cache`, and the offline copy is refreshed from the network, so a phone picks up a new build the next time the link is opened; if it is still running an older build it clears its offline copy and reloads once by itself. Phones that last opened the system before version v14 run the older update code, so they may need one extra reload, or closing and reopening the tab, the first time. Each release must change the build name in both `prototype/sw.js` (`CACHE`) and `prototype/register-sw.js` (`BUILD`); `tests/version.test.js` checks that they match.
- **Check the server itself:** `https://<your-service>.onrender.com/api/v1/health` should return `{"status":"ok","data_mode":"synthetic",...}`.

## 11.5b Accounts: sign in, request an account, forgotten password

The sign-in screen has two tabs, **Sign in** and **Request an account**, and a **Forgot password?** link.

- **Request an account.** The person gives their name, phone or e-mail, the role they need, their workplace, a username and a password (10+ characters with letters and digits). The account is created as *pending* and cannot be used. The system administrator sees the request under *Configuration > User accounts*, checks who the person is, chooses the role and the facility or health zone, and approves or rejects it. Self-registration without approval is deliberately not offered: accounts give access to health data, so a person must check each one. Requests are rate-limited.
  The workplace is chosen from lists: the health zone (with its province, or "provincial or national level"), then the facilities of that zone, "not attached to one facility" or "my facility is not in the list" (which opens a box to type its name). Nurses, clinicians and facility heads must give a facility; zone officers and RECO must give a zone. The chosen zone and facility are stored with the request (`request_zone`, `request_facility`) and are already selected when the administrator approves it.
- **Forgot password.** The person gives their username and a phone or e-mail. The answer is the same whether or not the account exists, so the form cannot be used to find usernames. The request appears under *User accounts*; the administrator confirms the person's identity (for example by phone), clicks *Create temporary password* and passes it on in person or by phone. It is shown once. At the next sign-in the person must choose a new password before anything else works (the server refuses every other request until then).
- **Change password.** Any signed-in user can change their password from the Home screen.
- **Disable an account.** The administrator can disable and re-enable accounts; a disabled account loses access at once.

Every step is in the audit log. There is no e-mail or SMS service yet, so reset links cannot be sent automatically; adding one later (with a gateway contract) would replace the manual temporary password.

## 11.5c Live data flow

Each save is sent to the server within about a second, and every signed-in screen asks the server for new information every 30 seconds (every 2 minutes in a hidden tab, and at once when the tab is shown again or the connection returns). Nobody needs to press Sync or reload. The header shows a "Live" pill with the time of the last exchange; a notice tells each person what has arrived for them. Offline, records stay on the device and go at the next connection, as before.

`tests/e2e_flow.test.js` checks this on a running server with accounts created through *Request an account* and approved by the administrator: seven people keep their screens open and the test waits for each item to arrive (nurse → clinician's alerts and the surveillance and zone queues; clinician's test request → laboratory; laboratory result → laboratory manager; approval → clinician, case confirmed; RECO report → surveillance; acknowledgement → zone officer).

## 11.5d Sessions, drafts, lock and AI support (phase 1)

- **Refresh.** The session (a token that expires after `TOKEN_TTL`, 12 hours by default) and the screen the person was on survive a refresh or a reload by the phone.
- **Drafts.** What is typed in a form or a record panel is kept on the device as a draft (browser storage, per account, 7 days), restored after a reload or a redraw, and removed when the form is saved or the person signs out. Passwords are never kept.
- **Lock.** After 30 minutes without use (Configuration > AI support and security, 5 to 240 minutes) the screen locks. The account password opens it: with the server when online (this also renews an expired session), otherwise against a salted PBKDF2 hash kept on the device.
- **Expired session.** The screen locks; nothing is deleted. Unsent records are sent once the password is entered.
- **Sign-out with unsent records.** They stay on the device for that account and are sent at its next sign-in.
- **Offline sign-in (mobile data off).** After a person has signed in once with the network on a device, they can sign in on it again without a network for `offline_days` days (Configuration > AI support and security; 30 by default, 0 switches it off, at most 90). The device keeps a salted PBKDF2 hash of the password and the account's role and workplace (`bdbv_offline_account:<username>`), never the password. Entries made offline wait on the device. When the server answers, the session is renewed with the password held in memory, or the person is asked for it again if the page was closed, and the entries are sent. A wrong password is refused offline. An account that has never signed in on the device is told to connect once first. A disabled account is only noticed at the next connection, and its offline sign-in is then removed.
- **Public reports with no network.** A member of the public (no account) who reports with no network, or while the server is not answering, is told the report is kept on the phone. It waits in a public outbox on that phone (`bdbv_public_outbox`) and is sent by itself as soon as the network returns while the page is open (also when the page is reopened later), and the reporter is told when it has gone.
- **Back.** Each screen opened goes into the browser history: the phone's Back button returns to the previous screen and first closes whatever is open on top (dialog, menu, details panel). A Back button is shown at the start of the menu. Back never returns to the sign-in screen of a signed-in person.
- **Deleting an entry.** A Delete button on the case result, the patient list, the community reports, the laboratory sample, the contact, and in the actions menu of each alert on the verification list (shown only to those allowed: the author, or the supervisor listed in docs/12 §12.5). A reason is required. On the server the record becomes a marker `{id, removed: {at, by, by_name, role, reason}}`: the previous version stays in `record_history`, the deletion is in the audit log as `record_delete` with the reason, incremental syncs carry the marker so every device removes the entry, and full syncs leave it out. Linked entries go with it (a case's alerts, its line on the verification list and its laboratory requests without results; the line of a rumour or community report). The server refuses `case_has_lab_result`, `lab_classified_case_cannot_be_deleted`, `sample_with_result_only_lab_manager`, `reason_required` and `forbidden`; a refused deletion puts the entry back on the device.
- **Erasing all records (fresh start for the pilot).** Configuration > Erase all records (system administrator, deployed system only): enter your password, type ERASE, press the button. `POST /api/v1/admin/erase-records {password, confirm: "ERASE", keep_history}` deletes every record and its history, and all AI suggestions; accounts, configuration and the audit log are kept (the erase is logged as `records_erase`). The time of the erase is stored as the data epoch (`config` key `data_epoch`), sent with every sync: each device that sees a new epoch empties its copy and downloads again. Entries a device had not yet sent are kept and sent.
- **Errors.** `POST /api/v1/client-errors` (rate-limited, `CLIENT_ERROR_RATE_LIMIT` per hour) records errors from phones in the audit log as `client_error`.
- **AI suggestions.** `GET /api/v1/ai/status`, `POST /api/v1/ai/analyse` and `POST /api/v1/ai/feedback` (surveillance roles: community reports and rumours, analysed in the background as they arrive); `POST /api/v1/ai/assist` with `task` = `brief` (counts only; surveillance, zone, decision-makers, facility heads, laboratory) or `lab_review` (pseudonymised sample and case summary; laboratory staff and manager). Fields named like a name, phone, contact or e-mail are dropped and phone numbers inside text are removed before anything is sent. Instructions and answer formats are in `prototype/ai-prompts.js`, shared with the claude.ai demonstration. **For the testing phase AI runs as soon as `ANTHROPIC_API_KEY` is set** on the server (Render > the service > Environment, then redeploy); the system administrator can switch it off in Configuration; removing the key disables it completely.

## 11.5e Setting up the AI on the server (Render)

The server can use **Google Gemini** (in use for the testing phase, free tier) or **Anthropic Claude** (paid). Only one is used at a time; `AI_PROVIDER` chooses.

**Rule for Google's free tier.** Under Google's terms, what is sent on the free tier may be used to improve Google's products and read by human reviewers, and Google asks that no sensitive or personal information is sent. The system removes names and phone numbers before sending, and the pilot holds synthetic data only, so the free tier is acceptable now. Before any real data: a paid tier (Gemini paid or Claude) and the Ministry's data agreement.

### Google Gemini (free tier)

1. **Get a key.** Go to aistudio.google.com and sign in with a Google account for the project (not a personal one if possible). Accept the terms. Choose *Get API key* > *Create API key*; let it create a new Google Cloud project, named for example `bdbv-pilot`. Copy the key.
2. **Give it to the server only.** In Render: the `bdbv-api` service > *Environment* > *Add environment variable*:
   - `AI_PROVIDER` = `gemini`
   - `GEMINI_API_KEY` = the key

   Save. Never put the key in the repository, in a chat or in a message.
3. **Optional:** `GEMINI_MODEL` for another Gemini model (default `gemini-flash-latest`). The free tier allows a limited number of requests per minute and per day, set by Google for each model; the current numbers are in AI Studio (*Rate limits*).
4. **Redeploy.** Saving the variables redeploys the service; if not, *Manual Deploy > Deploy latest commit*.
5. **Check.** Sign in as `sysadmin` > Configuration > *AI support and security*: it should read "AI service configured on the server (Google Gemini, model gemini-flash-latest): active". The switch there turns AI off and on for everyone without touching the key.
6. **Try it.** As `surveillance`: Verification > *AI: analyse new reports and rumours*, then open an alert and look for the "AI suggestion" box. As `zone.aru` or `admin.ph`: Home > AI situation brief > Refresh. As `labmgr`: open a sample with a result > *AI check*.

What an error means (shown on the screen, details in Render > *Logs*, lines starting `Gemini:`): `not_authorised` the key is wrong or was deleted; `rate_limited` the free quota for the minute or the day is used up (wait, or move to the paid tier); `model_not_found` the model name in `GEMINI_MODEL` does not exist; `refused` Google's safety filter blocked the text.

To move to Gemini's paid tier later: in AI Studio, set up billing for the same project; the key and settings stay the same.

### Anthropic Claude (paid)

1. At console.anthropic.com (may open platform.claude.com): add credit under *Billing*, a monthly cap under *Limits*, then create a key under *API keys*.
2. In Render: `AI_PROVIDER` = `anthropic` and `ANTHROPIC_API_KEY` = the key. Optional `AI_MODEL` (default `claude-opus-5-5`; `claude-sonnet-5-5` costs less).
3. Redeploy, check and try as above. A wrong key shows `not_authorised`, no credit a billing error in the log.

To stop all AI at once, switch it off in Configuration or delete the key variable in Render. To replace a key, create a new one, update the variable, then delete the old key.

What is sent: report text with names, phone numbers and contact fields removed, counts for the brief, pseudonymised sample details for the laboratory check (§11.5d), and the triage note for voice capture (phone numbers removed; health workers are asked not to say names in the note).

**Voice capture at triage on the deployed system.** With an AI service configured and the phone online, nurses and clinicians get *Extract answers with AI*, which sends the note to `POST /api/v1/ai/voice`; the server asks the AI for every form field the note mentions, with the allowed fields and answer format fixed by a JSON schema, and checks the answer against the form before it comes back. Offline, or with no AI service, the basic offline extraction (keywords) is used. Either way the proposals are reviewed one by one, and a list "Not in the note: ask the patient" shows the questions the note did not answer: no extraction can fill in what was not said.

## 11.6 GitHub Actions

| Workflow | When | What |
|---|---|---|
| `CI` (`.github/workflows/ci.yml`) | every push and pull request | Unit tests; backend API tests against a PostgreSQL service; browser tests of the offline app; starts the API with synthetic data and runs browser tests against it; builds the Docker image and, on `main`, publishes it to `ghcr.io` |
| `Publish app to GitHub Pages` (`pages.yml`) | push to `main` (app files) or manual | Publishes `prototype/` with `config.js` pointing at `BDBV_API_URL` |

The development branch is `claude/great-shannon-chjevm`. Merging it into `main` (through a pull request) triggers the image publication and Pages deployment.

## 11.7 Tests (run locally in this session)

| Test | Result |
|---|---|
| `backend`: `npm test` against PostgreSQL 16 (18 tests: health/data mode, authentication, scoping, redaction, server rescoring, write permissions, results entered by the laboratory and released only by the laboratory manager, verification rights, version conflicts and history, incremental sync, public rumours and rate limit, identifier reveal with logged reason, configuration rights, append-only audit, input validation, historical data: counts only, import rights, batches locked, demo password reset, account requests, approval, rejection, forgotten password, forced password change) | 18/18 pass |
| `tests/e2e_server.test.js` against the Docker Compose stack: app served by API, password sign-in shown and no demo accounts offered; public rumour to server without an account; nurse signs in (role from account, facility scope, names), triage synced and rescored to RED; surveillance without names; rumour acknowledged and synced; identifier export fetched from server with reason audited; Excel/PDF under the CSP; account requested on the sign-in screen and approved by the administrator; forgotten password handled with a temporary password and a forced change; a deployment never falls back to demonstration accounts (retries the server instead); no CSP or JS errors | 10/10 pass |
| `backend`: new tests for the officer list, error reporting and AI suggestions (off until switched on, surveillance roles only, nothing identifying the reporter sent, duplicates, feedback, background analysis) | 21/21 pass |
| `tests/e2e_phase1.test.js` on an emulated Pixel 7: refresh keeps session, screen and typed text, and updates continue; text in an open alert survives the 30-second update and a reload; rule priority and AI suggestion (mock) shown apart; assignment to accounts with instructions; lock, wrong password, unlock; expired session resumes; records saved offline kept after sign-out and sent at the next sign-in; a phone error reaches the audit log | 8/8 pass |
| `backend`: AI on when a key exists and can be switched off; brief and laboratory check by role; names and numbers removed | 22/22 pass |
| `tests/e2e_dashboard_ai.test.js`: My work opens exactly the records counted; AI brief for the zone officer; actions menu per alert with only valid steps; AI batch on reports; dashboard figures, bars and map zones open their records; laboratory manager requests a test; AI check before approval; case report PDF | 9/9 pass |
| `tests/e2e_flow.test.js` against an empty server (`SEED_DEMO_DATA=false`): seven new accounts, information passed from person to person without Sync or reload (see §11.5c) | 10/10 pass |
| Start-up with `SEED_DEMO_DATA=false` after a start with synthetic data: 1,267 demonstration records removed, a record entered by hand kept | pass |
| `backend`: deleting an entry (author, supervisors, reason, linked entries, history and audit, laboratory rules) and erasing all records (administrator only, password and ERASE, data epoch, historical data kept on request); offline sign-in period limits | 24/24 pass |
| `tests/e2e_v3.test.js` (erases the server it runs against): Back button; age range at triage; author deletes a case and it disappears for surveillance; surveillance deletes a duplicate alert from the actions menu; offline sign-in on an emulated Pixel 7 with the network off, entries sent when it returns; erasing all records empties every device | 8/8 pass |
| `backend`: voice capture on the server (nurses and clinicians only, answer checked against the form, phone numbers removed, schema sent to Gemini); Gemini errors | 27/27 pass |
| `tests/e2e_offline_flow.test.js` (empty server, new accounts): every sender works with the network cut, then it returns, and nobody presses Sync: public report kept on the phone then sent; RECO report; nurse high- and medium-risk patients; clinician test request; laboratory result; result approved while the nurse is offline; surveillance acknowledgement. Each reaches the intended people (surveillance, zone officer, clinician alerts and review list, laboratory, laboratory manager, nurse) | 12/12 pass |
| Existing suites (scoring, voice, i18n, offline e2e v1 and v2, boundary import) | pass |
| Docker image build (dependencies verified at build time) and `docker compose up` | pass |

The GitHub Actions workflows were written and checked for valid YAML, but have **not yet run on GitHub**: they run at the next push. The Render blueprint has not been deployed from here.

## 11.8 Not done yet (needed before real data or scale)

- Two-factor authentication, automatic password reset by SMS or e-mail (needs a gateway), password expiry. Account requests, approval and temporary passwords are in place (§11.5b).
- Server-side SMS alerts and escalation (needs an SMS gateway contract), and attachment storage for rumour photos.
- Backups and restore procedure, monitoring and alerting, log retention policy.
- Field-level merge of concurrent edits. Currently the first writer wins and the second gets the server copy.
- DHIS2 / IDSR / Go.Data / laboratory system interfaces.
- Penetration test, data-protection impact assessment, MoH approval: see §11.2.

## 11.9 Importing official boundaries (shapefile)

The map can draw official province and health-zone boundaries. None are included yet: they have to come from the Ministry of Health (DSNIS) or a source it accepts, such as GRID3. Until a file is imported, markers sit at provincial capitals and GeoNames towns, as described in document 10.

**What to send.** One layer for health zones and, if available, one for provinces. Any of these works:
- an ESRI shapefile, meaning the `.shp` together with its `.shx`, `.dbf` and `.prj` (and `.cpg` if there is one);
- the same files in one `.zip`;
- GeoJSON;
- a GeoPackage (`.gpkg`). Reading it needs Node.js 22.5 or later. One table can hold several levels; choose the rows with `--zone-filter` and `--province-filter`.

Projected files (UTM, for example) are converted to latitude/longitude using the `.prj`. Put the files in `data/boundaries/` on the development branch (GitHub: *Add file → Upload files*), or attach them in the chat, and say where the data come from and which version they are.

**Run the import.**

```bash
cd tools && npm install && cd ..
```

```bash
node tools/import_boundaries.js --zones data/boundaries/zones.zip --provinces data/boundaries/provinces.zip
```

The tool guesses which attribute holds the name (`NOM_ZS`, `ADM2_FR`, `Nom`, …). If it guesses wrong, name it with `--zone-field`, `--province-field` or `--zone-province-field`. `--tolerance` sets how much the outlines are simplified (default 0.005 degrees, about 500 m). Provinces and zones are simplified together so shared borders stay identical, and the result is stored as a compact topology that the app expands when it loads. `--alias "Name in file=Name in list"` accepts a spelling variant on purpose; every alias is listed in the report.

**What it writes.**

| File | Content |
|---|---|
| `prototype/boundaries.js` | Simplified outlines and the centre of each unit, loaded by the map |
| `docs/boundaries_import_report.md` | Which names matched the supplied province and health-zone lists, which did not, and how each zone's province in the file compares with the link proposed in the app |
| `config/zone_province_from_boundaries.json` | The zone → province links found in the file |

Names are matched after removing accents, case and prefixes such as "ZS" or "Zone de santé". A name that does not match is listed in the report and drawn as context with no data. It is never attached to the nearest list entry. The zone → province links in the file are not applied automatically: the system administrator reviews the report and confirms each link under *Configuration → Geographical hierarchy* (system administrator account), which is audited.

**What changes on the map.** Units are drawn with their outlines, units with events in the period are shaded, and each marker moves to the centre of its official boundary. Marker details say "centre of the official boundary" so the source of the position stays visible. Markers are still totals per administrative unit, never the position of a household, grave or facility.

The tool is tested on synthetic squares as a shapefile, GeoJSON, a UTM shapefile and a GeoPackage (`tests/boundaries.test.js`).

### Import done on 26 November 2026

The project supplied `DRC_admin_boundaries_ADM1_ADM2_ADM3.gpkg` (now in `data/boundaries/`), downloaded from the Humanitarian Data Exchange.

**Citation.** OCHA, *Democratic Republic of the Congo - Subnational Administrative Boundaries* (COD-AB), Humanitarian Data Exchange, https://data.humdata.org/dataset/cod-ab-cod. Source credited on HDX: Référentiel Géographique Commun (RGC). Version valid from 11 September 2019. The citation is stored with the boundaries (`--citation`) and shown under the map and the dashboard map. The licence shown on the HDX page should be checked before the file is redistributed outside the project.

 It holds one table with 26 provinces (ADM1), 164 territories (ADM2) and 519 health zones (ADM3), with P-codes and a validity date of 11 September 2019. The command used was:

```bash
node tools/import_boundaries.js --zones data/boundaries/DRC_admin_boundaries_ADM1_ADM2_ADM3.gpkg --zone-filter ADM_LEVEL=ADM3 --zone-field ADM_NAME --zone-province-field ADM1_NAME --provinces data/boundaries/DRC_admin_boundaries_ADM1_ADM2_ADM3.gpkg --province-filter ADM_LEVEL=ADM1 --province-field ADM_NAME --alias "Banjow Moke=Banzow Moke" --citation "OCHA, Democratic Republic of the Congo - Subnational Administrative Boundaries (COD-AB), Humanitarian Data Exchange, https://data.humdata.org/dataset/cod-ab-cod; source credited on HDX: Référentiel Géographique Commun (RGC); version valid from 2019-09-11"
```

Results (full detail in `docs/boundaries_import_report.md`):
- all 26 provinces and all 26 supplied health zones matched. "Banzow Moke" is spelt "Banjow Moke" in the file (Maï-Ndombe, P-code CD330201) and was matched through the alias above. The project confirmed on 26 November 2026 that they are the same zone; the map shows "also written Banjow Moke";
- the other 493 health zones are drawn for context and carry no data in this pilot;
- the file gives a province for every supplied zone. It agrees with the 22 links proposed earlier and fills the 4 that were unassigned: Baka → Haut-Lomami, Banga Lubaka → Kasaï, Bangabola → Sud-Ubangi, Banzow Moke → Mai-Ndombe. The app now uses these links, marked "from the official boundary file (to confirm)";
- `prototype/boundaries.js` is 379 KB.



## 11.10 Historical data on the server

Imported historical data (document 07, *Historical data* tab) are stored as a `history` collection: one record per uploaded batch, holding weekly counts per province or health zone and nothing else. The server checks every batch: only the expected fields are accepted, each row must be a date, place codes and six non-negative whole numbers, so names or other personal fields cannot be stored there. Surveillance officers, health-zone officers and public-health administrators can import and read batches (all zones, since the data are aggregated). Clinical and community roles do not receive them. A batch cannot be edited after upload; it can only be withdrawn, and both actions are kept in the record history and the audit log.

The pilot server still runs with synthetic data only (§11.2). Aggregated counts that have already been published, such as situation-report figures, carry no personal data, but uploading them to the pilot should be agreed with the Ministry of Health first.
