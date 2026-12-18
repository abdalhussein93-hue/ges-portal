# GES Operations Portal

One live web portal for the Global Emirates Services apps. Sign in once, pick an app:

| App | What it does |
|---|---|
| **Camp Management** | Rooms and beds, check in / check out, occupancy, company billing, man-days, location profit |
| **GES Manpower** | Staff list, transfers and resignations, vacation plan, monthly timesheet and salary |
| **Daily Costing & Stock** | Kitchen stock, daily consumption, monthly prices, man-days, budget per cost centre, alerts |
| **Duty Board** | Duty roster per department; department heads see only their department |
| **Dining Halls Management** | Dining hall gates: barcode and NFC cards, scanning on phones (camera, scanner or NFC), one meal per person, live counts, meal reports |
| **Menu** | Weekly food menus of Global Village (C2, Senior, Junior, Labour): the Executive Chef edits, an Admin approves, Excel and PDF ready to print |
| **Menu Costing** | Recipes of Global Village, and what each weekly menu costs per person with the prices of Daily Costing |
| **Parcel Orders** | Parcels each company orders for each meal, compared with the people in the camp and the people who entered the dining halls |
| **Assets** | The asset register: every list, transfers, receiving and damage with their notes, and QR / barcode labels to scan |

### Dining Halls Management

* **Every scan is decided by the server** (`POST /api/dining/scan`), so all gates share one list of who has
  eaten: a person refused at one gate is refused at every gate. A unique index in PostgreSQL refuses a
  second entry even when two gates scan the same card at the same moment.
* **No connection = no scanning.** The phone shows a red "No connection" banner and starts again by itself.
* Each scan is a row in `dining_scans` (kept forever, never part of the app document). Day and meal are
  worked out in camp time (Asia/Dubai). Rule: one entry per meal (default) or per day; meal times are set by an Admin.
* Roles: **Operator** = gate guard (scans only) · **Admin** = people, cards, companies, settings, "let in again",
  import · **Viewer** = records and reports.
* The old offline Mess Hall app's backup files (`mess_backup_*.json`) can be brought in from Settings; a record
  already brought in is skipped, so files from several phones can be merged safely.
* On a phone: open the portal in Chrome → Dining Halls → menu ⋮ → *Add to Home screen*.

### Menu

* Global Village only. Roles: **Viewer** = approved menus · **Executive Chef** = edits · **Admin** = approves.
* A week of one menu is edited as a draft and sent as a whole. Until an Admin approves it, everyone else keeps
  seeing the menu approved before. An approval counts only for the version the Admin had on the screen.
* The browser cannot change this document directly: every step is a request to `/api/menu/...`, checked and
  recorded on the server (`src/services/menu.js`; rules shared with the page: `src/domain/menu.js`).
* **Make next month** copies each week from 14 days before (the menus repeat every two weeks), as drafts.
* **Import Excel** (Admin) reads the company's workbooks, shows what it found and what it did not understand, and
  never overwrites a week: a different week becomes a draft.
* **Name tags** makes the cards that stand next to the food (A4, 8 on a page, with lines to cut) from a day of an approved
  menu, or from names typed for an event. Corrected names and typed cards are kept in that browser only.
* Every dish has an id that never changes, also when it is renamed or joined with another spelling.
* **Main courses** of lunch and dinner are coloured by cuisine (Continental, Italian, Arabic, Indian) on the
  screen, in Excel and in PDF, with a key. C2 lines are marked by their name (not the VEG lines). An Admin marks
  any line with *Mark main courses* (`POST /api/menu/main`), also for the later weeks; it needs no approval and a
  Chef's draft keeps the marks. Weeks brought in from Excel are marked again.

### Menu Costing

* Global Village only. Roles: **Executive Chef** = changes recipes · **Admin** = approves them, links prices and dishes.
  There is no Viewer: only these two see costs.
* It reads the Menu and Daily Costing and never changes them. Its own document is changed only by requests to
  `/api/menucost/...` (`src/services/menu-cost.js`; rules shared with the page: `src/domain/menu-cost.js`).
* A material takes its price from one Daily Costing item, with how many kg, ltr or pieces that price buys. The price
  is the one of the day that is costed. Without a link the typed price is used, and the page says so.
* A menu dish uses the recipe with the same name, or the recipes an Admin chose for it.
* An Admin can enter, for each menu, how many of 100 people take a dish (without it: everyone).
* Cost per person = all lines of the day added up, each for the part of the people who take it. A missing recipe or price is always shown, never counted as zero silently.
* C2 people are part of the Seniors in the Budget of Daily Costing; an Admin enters how many they are.
* **Recipe check** (`src/domain/recipe-check.js`) puts the recipes next to the real use. For each day the Chef confirmed
  in Daily Costing and each of its groups (Senior → C2 + Senior menus, Junior → Junior, Worker → Labour):
  dishes of the menu × recipe per person × share who take it × people, next to the group's consumption, added up per
  Daily Costing item. People come from Camp Management (the counts Parcel Orders keeps each day: Super Senior → C2,
  Senior, Junior, Worker → Labour) or from the Budget. A day whose menu or people are not known is left out.
  Within ±10 % the recipes are right; outside, up to half or double, an Admin can make **recipe drafts**: the material's
  quantity × the same factor in every recipe served those days (needs 14 compared days). Further off is only shown, to
  be checked (a wrong link, unit or "for how many people"). Drafts wait for approval like any change; nothing in Daily
  Costing, the Menu or Camp Management is changed.
* **Excel / PDF** downloads the costs, summary, recipes, materials and dishes, or everything. The files are made in the
  browser (`menu-costing-report.js` = the tables, `/shared/table-files.js` = Excel and PDF), and every download is recorded.
* **Import** reads a backup of the old Kitchen Costing Console. It adds what is missing and never changes what is
  here. Recipes that were never finished (empty, or a material without a quantity) are not brought in.
* **Import > Recipes from Excel** (Admin): downloads an Excel of the dishes that have no recipe yet, each with
  SUGGESTED materials for 1000 people (general quantities from the dish name, `recipe-sheet.js`) for the Executive
  Chef to check and correct. The corrected file is read in the browser and shown before anything is saved; the
  Admin imports it approved, or waiting for approval. A recipe whose name is already here is never changed.
* **Import > Replace recipes from a recipe book** (Admin): an Excel recipe book (`recipe-book.js`: sheets Recipes,
  Details, Materials) with the method, allergens, portion and share of people of each recipe, and **no prices**. Before
  anything is saved the page shows the new recipes, the old recipes they replace (same name: always; a name that looks
  the same: when ticked) and where each material takes its price from (a material that is here, or a new one linked to
  a Daily Costing item, suggested and editable). Confirm does it in one step: new recipes approved, old ones switched
  off (never deleted), dish links moved to the new recipe, and Labour menu dishes without a share take the recipe's
  share (80: meat and eggs). A book with any mistake, an old recipe with a draft, or a name already in use is refused
  with nothing changed. Daily Costing and the Menu are only read.
* **Deleting** (Admin): tick recipes, materials (with their price and Daily Costing link) or dish choices (the recipes
  chosen for a dish and its percentages) on their pages and press *Delete ticked*, or delete whole lists with
  **Import > Start again**. DELETE must be typed. A full copy of Menu Costing is stored first (Backups page), and the
  delete is in the activity log. A material still used by a recipe that stays is not deleted; a dish that used a deleted
  recipe keeps its other recipes or is found by name again. Dish names (Menu), Daily Costing and its prices are not touched.
* **How it is made** on every recipe: method, allergens (gluten, milk, egg, fish, soy, mustard, nuts) and portion per
  person. Chef or Admin; it changes no cost, so it needs no approval, and is kept in the history.
* **Portion guide** (Recipes page, Admin changes it): portions per person. A recipe that names a guide line and its main
  material is compared with it; more than 5 % off shows **Outside the portion guide** on Recipes and Recipe check (information only).

### Parcel Orders

* Each camp has its own orders. Roles: **Viewer** = looks and downloads · **Catering Supervisor** = enters the orders of today and the
  coming days · **Admin** = also past days, company names, the food categories of the halls, and comparing a past meal with the camp of now.
* For each company, food category and meal: **left = people in Camp Management − parcels − people who came in**. Below zero is shown in red, also on
  the admin's home page. People are counted like the Food Categories page: occupied beds, without GES.
* Dining Halls has no food category, but a card works only in its own hall, so the hall tells the category. A hall takes the
  category of its name ("Worker 2" = Worker; Super Senior eats in the Senior hall unless it has its own); an Admin can choose
  others under **Halls**. Categories that share a hall are counted together for who came in and what is left.
* An order larger than the company is saved only with a reason.
* People move, so the people of a meal are kept when it ends; a past day never changes by itself. Days before the first order
  have no kept people and are not compared.
* A company written differently in Dining Halls is reported as not recognised; an Admin links the name once.
* The browser cannot change this document directly (`src/services/parcel.js`; rules shared with the page: `src/domain/parcel.js`).

### Assets

* One asset register for the company: the lists (Kitchen, Caravans, Vehicles …) in groups, with transfers, receiving and damage.
  Roles: **Viewer** = looks, scans and downloads · **Store Keeper** = adds and changes assets, records transfers, receiving and
  damage, prints notes and labels · **Admin** = also Setup (lists, sites, choices), cancels a movement, retires an asset, imports.
* The same rules as the Excel "Master Asset Register": **in = Qty Found (or Qty per Register) + received; current = in − transferred
  − damaged**, and the same stock status ("⚠ Over-issued", "Fully Moved" …). A transfer or damage larger than the stock is refused.
* Asset IDs are given by the list: GES-CODE-001, 002 … An ID is never given twice, also not one of a retired asset.
* Nothing is deleted: an asset is **retired** and a movement **cancelled**, each with who and why, and both stay in the history.
* Each document (several lines) prints as a PDF on the company form: Transfer Note, Delivery Note, Damage Note.
* **Labels** (PDF, A4 sheet of 3 × 8 stickers of 70 × 37 mm, or one label a page for a label printer): a QR code that opens the
  asset from any phone camera (`/assets/#a=GES-KUT-001`), and a Code 128 barcode read by the **Scan** page (the phone camera,
  also on iPhone) and by USB scanners. Only IDs of the register are accepted, so a wrong read never opens a wrong asset.
* **Import** (Admin, once): the Excel register is read in the browser, shown first (with every line that cannot be brought in and
  why), and saved only into an empty register. After that the online register is the master; **⤓ Excel** downloads it any time.
* **Count** (physical verification): an Admin opens a count (date, register cut-off date, site, department, verifier; every
  list, chosen lists or one physical location). One count is open at a time. Store Keepers count together from their phones:
  scan a label (or type the ID) → the asset opens with what is expected → "✓ OK as registered" or the quantity found, condition,
  tag, matches, exception and remarks. An asset that is not in the register is added as "Unrecorded Asset". The Admin sees the
  differences, then closes the count: what was found is written on each asset; an asset that was not counted is marked
  "Not Found / Investigate", its quantity is **not** changed. From then on **current = what was found + movements after the
  cut-off date**; a movement dated on or before it is refused, and Qty Found of a counted asset is set only by a count.
  A closed count cannot be changed; an open one can be cancelled with a reason. Files: the Physical Verification Checklist
  (PDF, with signatures; an open count prints with Found empty, for counting on paper), the differences only, and Excel.
* **On a phone** the page has its own layout: a bar at the bottom (Home, Scan, Count, Register, More), big buttons, cards
  instead of tables, and text that does not make the phone zoom. **Counting mode** keeps the camera on: each label read
  beeps and shows the asset with what is expected, − / + and one big "✓ OK"; a different number is marked "Quantity
  Difference" by itself, and "⚠ Problem…" gives one-tap choices (not found, damaged, another place, label broken, every
  field). "Still to count" is grouped by location. A transfer, receiving or damage goes in three steps: assets, details, check.
* The browser cannot change this document directly (`src/services/assets.js`; rules shared with the page: `src/domain/assets.js`).
  The QR code is made with `public/apps/assets/vendor/qrcode.js` (qrcode-generator 1.4.4, MIT licence).
  Every change is kept with the old and new order, who made it and when. Daily Costing is not changed by it.

Everyone works on the same data, from any browser (PC, tablet, phone). A change made by one person
appears on everyone else's screen within a second. The app screens are the same as in the desktop programs.

---

## Technologies

| Part | Technology |
|---|---|
| App screens | HTML5, CSS3, JavaScript (the original apps, unchanged), SheetJS + ExcelJS for Excel |
| Server | **Node.js 22**, built-in `http` module, one dependency: **`pg`** (PostgreSQL driver) |
| Database | **PostgreSQL 16** |
| Live updates | Server-Sent Events |
| Saving and merging | change "patches" shared by browser and server (`src/domain/patch.js`) |
| Passwords | scrypt with a random salt per password |
| HTTPS | Caddy (free certificate, renewed automatically) |
| Packaging | Docker + Docker Compose |
| Tests | Node.js test runner, against a real PostgreSQL database; GitHub Actions on every push |

## Accounts and roles

* **Portal admin** – manages users, backups, imports; is Admin in every app.
  The first one is created on the first start from `ADMIN_USERNAME` / `ADMIN_PASSWORD`.
* Every other person gets a **role per app**: No access · Viewer · Operator · Admin.
  In Parcel Orders, Operator is called **Catering Supervisor**; in Assets, **Store Keeper**.
  In Daily Costing, Operator is called **Store Keeper**, and there is one more role, **Executive Chef**:
  the Store Keeper enters each day and sends it, the Chef changes amounts if needed and confirms it (or returns
  it with a reason), and only an Admin changes or unlocks a confirmed day. Every amount changed while a day
  waits is recorded. Until someone has the Chef role, only an Admin can confirm days.
* Daily Costing, **Why the cost changed** (Admin only): a day against the day before (or the same day last week),
  or a month against the month before on the same days. The change is split into more or fewer people (the
  per-person counts of the Budget page), prices, and more or less used for each person; these three always add up
  to the change. Then by group, by category, the items that changed it most, unusual days and missing data
  (rules: `public/shared/costing-insight.js`, page: `costing-why.js`).
* Daily Costing, **Cost by Category** shows the cleaning category in four parts: Housekeeping, Laundry, Kitchen
  Cleaning and Disposable, with what was used against the Budget page. An Admin sorts the items
  (*Sort cleaning items*); an item not sorted yet is placed by its name and marked as a guess (`costing-clean.js`).
* In Manpower, a vacation starts only when an **Admin** confirms that the person left, with the real date. Until
  then the person counts as working. Vacations that began before 2 December 2026 are not affected
  (rule: `src/domain/leave.js`).

* **One device per account.** The first browser a person signs in from is linked to the account; any other is refused,
  even with the right password, and the attempt is written to the activity log. Users → the person → *Allow a new
  device* forgets the old one. Portal admins and accounts that are only a Dining Halls gate guard may use any device;
  an admin can change this for each person (rule: `src/domain/devices.js`). A "device" is one browser on one phone
  or computer: clearing its cookies, or a private window, makes it a new device.

| Role | Camp Management | Manpower / Costing |
|---|---|---|
| Viewer | sees everything except Location Profit; cannot change anything | sees everything; cannot change anything |
| Operator | check in/out, reservations, resident details, room sizes, bathrooms, housekeeping | can change data |
| Admin | everything: blocks, rooms, capacity, companies, camps, deleting log records, profit | everything (Costing: also "Clear day") |

The **server** enforces the roles. A blocked attempt is refused, explained to the user and written to the activity log.

---

## How data is protected (no data loss)

1. **Every change is written to PostgreSQL inside a transaction before the browser is told "saved".**
   If the database write fails, nothing changes and the browser keeps the change and retries.
2. **Every change is kept forever** in `app_changes`, with who made it and when.
   A full copy (`app_documents`) is written every 50 changes and at shutdown;
   at start-up the server loads that copy and replays the changes after it. The restart test proves the
   data comes back identical.
3. **Full copies** (`app_snapshots`) are kept at the start of each day (60 days), before every import, and
   whenever an admin clicks *Back up now*. Admins can download any of them.
4. **Nightly database dump** (`pg_dump`) of everything, written to `./backups` on the server (30 days).
5. **Several people at once**: each browser sends only what it changed; the server applies changes one at
   a time and merges them record by record. If two people change *the same field of the same record*
   at the same moment, the later one wins. If a change cannot be applied (e.g. the room was deleted
   meanwhile) the user is told and it is recorded in the activity log. Nothing is silently dropped.
6. **Only one server** may write to a database (a PostgreSQL lock); a second one refuses to start.
7. **Imports** (replacing an app's data) keep the old data as a backup first.
8. **Dining hall scans** are rows in `dining_scans`, each written before the gate is answered, and included in
   the nightly database dump.

### Text cleaning

To stop one user from planting code that runs in another user's browser, a few characters are swapped
for look-alikes when saved. **Nothing is deleted**:
* Camp Management: `<` `>` `"` `'` become `‹` `›` `”` `’` (the Camp screens put names inside page code).
* Manpower and Costing: `<` `>` become `‹` `›`.

Importing the real data from this company's desktop programs changed exactly one value: `Côte d'Ivoire`
became `Côte d’Ivoire` in the Camp nationality list.

---

## Put it online on Railway (recommended)

The Railway service settings are kept in `.railway/railway.ts` (Railway's Infrastructure as Code): Railway builds the
`Dockerfile`, checks `/healthz`, restarts on failure, and runs **one** copy of the server (the server is the single
writer of the database - do not add replicas). Railway does not read this file during deploys: after changing it, run
`railway config plan` (preview) and `railway config apply` from the project folder (needs `npm install` for the
`railway` dev package). Service variables are not managed by the file (they stay as set in Railway).

1. On [railway.com](https://railway.com): **New Project → Deploy from GitHub repo** → choose this repository
   (allow Railway's GitHub app to read it).
2. In the project: **+ New → Database → PostgreSQL**.
3. Open the portal service → **Variables** and add:

   | Variable | Value |
   |---|---|
   | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` (Railway fills in the private address of the database) |
   | `ADMIN_USERNAME` | `admin` |
   | `ADMIN_PASSWORD` | your admin password (kept only in Railway, never in the code) |
   | `ADMIN_MUST_CHANGE` | `false` |
   | `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` | `30` (gives the old server time to save and hand over during a deploy) |

   `PORT` is set by Railway, and `TRUST_PROXY=1` is already set in the Dockerfile.
4. Portal service → **Settings → Networking → Generate Domain** (or add your own domain). HTTPS is automatic.
5. Railway deploys. The logs end with `[start] ready.` Open the domain and sign in as the admin.
6. Bring in the desktop data and create the accounts (steps 7–9 of the next section).

**Updating:** push to GitHub; Railway deploys automatically. The new server starts while the old one is still running,
answers "updating, please wait" for a few seconds, waits for the old one to stop, then takes over with the same data.
Saves made during the switch are retried by the browsers, not lost.

**Backups on Railway:**
* inside the database (always on): every change, daily copies (60 days), copies before imports - see *Users, backups & activity*;
* **turn on Railway's own backups** for the PostgreSQL service (PostgreSQL service → *Backups*, set a daily schedule);
* keep an **off-site copy**: download *Download current data* for each app weekly, or run `pg_dump` from your PC
  against the PostgreSQL service's public connection URL.

The `backup` service in `docker-compose.yml` is for a self-managed server (next section); Railway does not use it.

## Put it online on your own server (Docker Compose)

You need a Linux server (for example 2 vCPU / 2 GB RAM, Ubuntu 24.04) and a domain or sub-domain.

1. **DNS:** add an **A record** for your domain (e.g. `portal.yourcompany.com`) pointing to the server's IP address.
2. **Install Docker** on the server:
   ```bash
   curl -fsSL https://get.docker.com | sh
   ```
3. **Get the code** onto the server:
   ```bash
   git clone https://github.com/<your-account>/<your-repo>.git /opt/ges-portal
   ```
4. **Settings:**
   ```bash
   cd /opt/ges-portal
   cp .env.example .env
   nano .env
   ```
   Set `DOMAIN`, a long random `POSTGRES_PASSWORD` (letters and numbers), and `ADMIN_PASSWORD`.
5. **Start:**
   ```bash
   docker compose up -d --build
   ```
6. Open `https://<your domain>` and sign in as the admin.
7. **Bring in the data** from the desktop programs: *Users, backups & activity → Backups & import*.
   Choose the app and its `app_data.json` from `%APPDATA%` on the desktop PC:

   | App | Folder in `%APPDATA%` |
   |---|---|
   | Camp Management | `global-village-camp-management` |
   | GES Manpower | `ges-manpower-system` |
   | Daily Costing & Stock | `ges-daily-costing-stock` |

8. **Create the accounts** on the Users page and give each person their temporary password privately.
9. In Manpower → Timesheet, load the company timesheet `.xlsx` once. It is stored on the server for everyone.

Only ports 80 and 443 need to be open.

### Updating

```bash
cd /opt/ges-portal
git pull
docker compose up -d --build
```
Database changes (migrations) are applied automatically at start-up.

---

## Operations

| Task | How |
|---|---|
| See the logs | `docker compose logs -f app` |
| Status of each app's data | `docker compose exec app node src/cli.js status` |
| Forgotten admin password | `docker compose exec app node src/cli.js reset-admin` (prints a temporary password) |
| Someone forgot their password | Users → the person → *New temporary password* |
| New phone or computer, or cookies cleared | Users → the person → *Allow a new device*, then they sign in there |
| Someone left | Users → the person → *Disable account* (signs them out at once, keeps their name in the history) |
| Download a backup of one app | *Backups & import* → *Download* |
| Restore one app from a backup | download the backup, then *Import and replace* it (the current data is kept as a backup first) |
| Restore the whole database | see below |

### Restore the whole database from a nightly dump

```bash
docker compose stop app
docker compose exec backup sh -c 'pg_restore --clean --if-exists -d portal /backups/portal_YYYY-MM-DD_HHMM.dump'
docker compose start app
```

**Keep a copy of `./backups` somewhere else as well** (another server, cloud storage). A backup kept only on the
same server does not protect against losing that server.

---

## Development

Requirements: Node.js 22+, PostgreSQL 16.

```bash
npm install
```

```bash
cp tools/app-sources.example.json tools/app-sources.json
```

```bash
npm run build:apps
```

`build:apps` rebuilds `public/apps/*` from the desktop programs (paths in `tools/app-sources.json`). It moves
built-in personal data out of the pages into `seed/`, which is never committed, and removes written-in
passwords. Every edit must match exactly, or the build stops.

Run locally (any empty PostgreSQL database):

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/portal ADMIN_PASSWORD=choose-a-password npm start
```

Tests (the test database is **wiped**; its name must contain "test"):

```bash
TEST_DATABASE_URL=postgres://user:pass@localhost:5432/portal_test npm test
```

### Project layout

```
src/
  server.js            start-up, single-server lock, housekeeping, clean shutdown
  app.js               request handling: sign-in checks, roles, app files, errors
  config.js            settings from environment variables
  container.js         creates repositories and services
  cli.js               reset-admin, import, status
  db/                  connection pool, migrations (SQL), single-server lock
  domain/              merge engine (patch.js), text cleaning, roles, per-app rules (apps/)
  repositories/        one class per table, parameterised SQL only
  services/            auth, passwords, user admin, documents (data safety), live updates
  http/                router, request/response helpers, static files, security headers
  routes/              pages, auth, apps (data/changes/files), admin
public/
  index.html login.html admin.html     portal pages
  shared/              portal bar + sync layers that connect each app to the server
  apps/                the three apps (built by tools/build-apps.js)
test/                  unit tests and integration tests (real PostgreSQL)
tools/                 build of the apps from the desktop programs
scripts/backup-loop.sh nightly pg_dump
```

### Settings

| Variable | Default | Meaning |
|---|---|---|
| `DATABASE_URL` | – (required) | PostgreSQL connection |
| `PORT` / `HOST` | 8080 / 0.0.0.0 | where the server listens |
| `TRUST_PROXY` | off | `1` behind Caddy/Nginx (HTTPS cookies, real client addresses) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | admin / random | first super user, only on the very first start |
| `ADMIN_MUST_CHANGE` | false if a password is given | force a new password at first sign-in |
| `SESSION_IDLE_MINUTES` | 15 | sign-out after this many minutes without using the portal (mouse, keyboard, touch; a warning comes one minute before). `0` = off. Accounts that are only a Dining Halls gate guard use `SESSION_IDLE_HOURS` instead |
| `SESSION_IDLE_HOURS` / `SESSION_MAX_DAYS` | 12 / 14 | sign-out when no page is open at all / at the latest |
| `SNAPSHOT_DAYS` | 60 | daily copies kept in the database |
| `CHECKPOINT_EVERY` | 50 | changes between full copies |
| `MAX_UPLOAD_MB` | 80 | largest import / save |
| `DATABASE_POOL_SIZE` | 10 | database connections |
| `LOCK_WAIT_SECONDS` | 600 | how long a new server waits for the previous one to stop during a deploy |
