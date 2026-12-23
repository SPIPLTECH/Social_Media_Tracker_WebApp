# ALC Social Media Activity & Reach Tracking System

Tracks Facebook / Instagram campaign participation of ~500 Authorised Learning Centres (ALCs) for the
Vidarbha AI Awareness Campaign. Members **do not** connect social accounts: they submit post links and
Insights screenshots, and admins verify them. No scraping, no unofficial Meta APIs.

| Phase | Scope | Status |
|---|---|---|
| 1 | Foundation, MongoDB schemas, ALC management, Excel/CSV import with validation report, admin auth | **Done** |
| 2 | Dashboard (KPIs, charts), full RBAC UI, admin management | Next |
| 3 | Member submission links, post submission, Cloudinary screenshot upload | |
| 4 | Verification workflow & audit trail | |
| 5 | Views / reach analytics, metric snapshots, OCR assist | |
| 6 | Daily tracking (GREEN/RED/YELLOW/GREY), scheduled job, reports & exports | |
| 7 | Production hardening & Vercel deployment | |

## Stack

Next.js 16 (App Router, Route Handlers, `proxy.ts`) · React 19 · TypeScript · Tailwind CSS v4 · Lucide ·
MongoDB Atlas + Mongoose 9 · Zod · jose (session JWT) · bcryptjs · SheetJS (Excel/CSV) · Vitest.
Recharts, React Hook Form, TanStack Table and Cloudinary are added in the phases that need them.

> **Why SheetJS from cdn.sheetjs.com?** The source workbook is a Microsoft Forms export that uses
> namespace-prefixed SpreadsheetML (`<x:worksheet>`), which ExcelJS cannot read. The `xlsx` package on the
> npm registry is frozen at 0.18.5 with known advisories, so the official SheetJS 0.20.3 tarball is used.

## Quick start (local)

```bash
npm install
cp .env.example .env            # then fill in MONGODB_URI and AUTH_SECRET
npm run admin:create -- --email you@example.org --name "Your Name"      # prompts for a password
npm run alcs:import -- "data/Instagram & Facebook Link(1-46).xlsx" --dry-run   # preview
npm run alcs:import -- "data/Instagram & Facebook Link(1-46).xlsx"             # commit
npm run dev                     # http://localhost:3000
```

Imports can also be done from the UI: **Data Imports → choose file → Preview import → Confirm import**.

| Script | Purpose |
|---|---|
| `npm run dev` / `build` / `start` | Next.js dev server / production build / production server |
| `npm run typecheck` | TypeScript check |
| `npm test` | Unit + integration tests (needs a local MongoDB; uses database `alc_tracking_test`, override with `MONGODB_URI_TEST`) |
| `npm run admin:create -- --email … --name … [--role SUPER_ADMIN\|DISTRICT_ADMIN] [--districts A,B]` | Create an admin or reset their password. Password comes from `ADMIN_PASSWORD` or an interactive prompt (min 12 chars, upper + lower + digit). |
| `npm run alcs:import -- <file> [--mode skip\|update] [--dry-run]` | Import ALCs from .xlsx/.csv via the same service as the UI |

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI` | Yes | MongoDB connection string including the database name, e.g. `mongodb+srv://user:pass@cluster.mongodb.net/alc_tracking`. Server-only. |
| `AUTH_SECRET` | Yes | ≥ 32-char secret that signs admin session tokens. Generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Changing it signs everyone out. |
| `NEXT_PUBLIC_APP_URL` | Yes | Public base URL; used to build member submission links (Phase 3). The only public variable. |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Phase 3 | Screenshot storage with signed uploads. Server-only. |
| `OCR_API_KEY` | Phase 5 (optional) | Added only if an OCR / vision provider is integrated. |
| `META_ACCESS_TOKEN` | For auto-tracking | Long-lived (System User) token for Instagram Business Discovery. Server-only. |
| `META_IG_BUSINESS_ACCOUNT_ID` | For auto-tracking | Your own Instagram Business account ID (the querying account). |
| `META_APP_SECRET` | Recommended | Signs each call with `appsecret_proof`. |
| `META_GRAPH_API_VERSION` | Optional | Defaults to `v23.0`; set to the version shown in your App Dashboard. |
| `CRON_SECRET` | For scheduling | Bearer secret for `/api/cron/instagram-sync` (Vercel Cron / Apps Script). |

Never prefix secrets with `NEXT_PUBLIC_`. `.env` is gitignored, and so are `data/*.xlsx` and `data/*.csv`, because the source files contain contact details.

### MongoDB Atlas setup (summary; full deployment guide comes in Phase 7)
1. Create a project and a cluster (M0 is fine for development; M10+ is recommended for production backups).
2. **Database Access** → add a user with *readWrite* on the `alc_tracking` database only.
3. **Network Access** → add your IP for local work. Vercel's serverless functions have dynamic IPs, so allow `0.0.0.0/0` and rely on the strong user password, or use Atlas's Vercel integration.
4. **Connect → Drivers**, copy the `mongodb+srv://` string, and append `/alc_tracking` before the `?`.
5. Indexes are created automatically by Mongoose on first use. In production you can call `Model.syncIndexes()` once from a script instead.

## Instagram auto-tracking (Meta official API)

Every ALC's Instagram account is checked automatically through Meta's **Instagram Business Discovery API**,
which uses *your* Instagram professional account to read other accounts' public posts. The **Daily Tracking**
page shows, next to each ALC, whether it posted that day (posts/reels with links, likes and comments) and a 7-day history.

| Can be tracked | Cannot be tracked (shown as "Can't track", never as "Not posted") |
|---|---|
| ALC accounts that are Instagram **Business** or **Creator** accounts | Personal Instagram accounts, unknown usernames, ALCs without a valid username |

* **Reach / views are not available** for other people's accounts. Meta only shows insights to the account owner, so only public like and comment counts are recorded.
* **Facebook is not auto-tracked yet.** Reading other Pages' posts needs Meta's *Page Public Content Access* feature (business verification and app review). Personal Facebook profiles can never be read through the API.
* Status rules: **Posted** = a post was published that IST day. **No post yet** = today, checked today, nothing yet. **Not posted** = past day, and a successful check ran after the day ended. **Not checked** = no successful check covers that day.

### Meta API setup (one time)
1. **Instagram account**: use (or create) an Instagram **Business** account for your organisation and connect it to a Facebook Page in Meta Business Suite.
2. **Meta app**: at developers.facebook.com → *Create app* → type **Business** → attach it to your Business portfolio. Add the **Instagram Graph API / Instagram API with Facebook Login** product.
3. **System User token** (recommended, does not expire): business.facebook.com → *Business settings → Users → System users* → add an Admin system user → *Assign assets*: your Facebook Page and Instagram account, plus the app → *Generate new token* for the app with the permissions `instagram_basic`, `instagram_manage_insights`, `pages_read_engagement`, `pages_show_list`, `business_management`. → **`META_ACCESS_TOKEN`**
4. **Instagram account ID**: Graph API Explorer → `GET /me/accounts?fields=name,instagram_business_account` with the token, and copy `instagram_business_account.id` (a long number starting with 1784…). → **`META_IG_BUSINESS_ACCOUNT_ID`**
5. **App secret**: App Dashboard → *App settings → Basic → App secret*. → **`META_APP_SECRET`**
6. **API version**: shown at the top of the App Dashboard (e.g. `v23.0`). → **`META_GRAPH_API_VERSION`**
7. Restart the app, open **Daily Tracking → Check now**. Each run checks up to 120 accounts (those checked longest ago first) and stops early on Meta rate limits.

### Daily schedule (ready by the 6 PM review)
Everything runs in small steps through the day, so nobody has to press anything:

| Time (IST) | What runs | Cost |
|---|---|---|
| 07:00-23:00, every call | A batch of Instagram Business/Creator accounts via Meta; each account at most every `INSTAGRAM_RECHECK_MINUTES` (120), personal accounts once a day | Free |
| 13:00 | Facebook check (Apify) of every visible profile that has not posted yet today | ~$0.004 per profile |
| 17:00 | Facebook check again, only ALCs still without a post today - finishes ~17:15 | less than 13:00 |
| any call | Finished Apify runs are collected; posts appear on the dashboards | - |

Scheduled Apify runs stop for the month once `APIFY_MONTHLY_BUDGET_USD` is spent (5 = Apify free plan; raise to 19 on Starter).

**Who calls it.** `GET /api/cron/instagram-sync` with `Authorization: Bearer <CRON_SECRET>` runs one step; repeated or overlapping calls are safe.

* **Laptop / office PC:** `npm run worker` does the same every 10 minutes while the machine is on. `scripts/install-worker-task.ps1` registers it in Windows Task Scheduler (starts at logon, restarts if it stops).
* **Deployed (recommended):** `.github/workflows/sync.yml` calls the endpoint every 15 minutes from 07:00 to 23:00 IST for free. Add repository secrets `APP_URL` and `CRON_SECRET`. Vercel Hobby cron runs only once a day, so `vercel.json` keeps one nightly run as a safety net.
* Running both at once is fine: every step is idempotent and Apify slots run only once.

## Deploying to Vercel
1. Push this folder to a private GitHub repository (`.env` is git-ignored - never commit it).
2. In Vercel: *Add New → Project → Import* the repository. Framework: Next.js (defaults are fine).
3. *Settings → Environment Variables*: add every key from `.env` (`MONGODB_URI`, `AUTH_SECRET`, `META_*`, `CRON_SECRET`, `APIFY_*`, `INSTAGRAM_*`, `CAMPAIGN_START_DATE`). Deploy.
4. MongoDB Atlas → *Network Access*: allow `0.0.0.0/0` (Vercel has no fixed IPs; access stays protected by the database user's password).
5. GitHub repository → *Settings → Secrets and variables → Actions*: add `APP_URL` (the Vercel URL) and `CRON_SECRET`. Run the *Scheduled sync* workflow once by hand to check it returns `HTTP 200`.
6. Once the deployed schedule works, the laptop worker can be removed: `Unregister-ScheduledTask -TaskName "ALC Tracker Worker"`.

## District uploads (DCU)

District admins can upload their own ALC list from **Data Imports**. Every ALC in the file is assigned to the DCU's district.
Existing ALCs with no district get the DCU's district filled in. ALCs already registered under another district are reported
as "Other district" and never changed. Super admins can optionally give a district that fills rows without one in the file.

## Architecture

```
Browser (admin UI, React client components)
   │  fetch /api/*  (JSON envelope: { success, data } | { success:false, error:{code,message} })
   ▼
src/proxy.ts ── rejects requests without a valid signed session (401 / redirect to /login)
   ▼
Route handlers (src/app/api/**/route.ts)
   │  requireAdmin(roles) → re-loads the admin from MongoDB (active? session version?)
   │  Zod validation · same-origin check on mutations · alcScope() district filter
   ▼
Services (src/services/*) ── business logic: import, queries, mutations, audit
   ▼
Mongoose models (src/models/*) ──► MongoDB Atlas (single source of truth)
```

* **Sessions**: an HS256 JWT in an `httpOnly`, `SameSite=Lax` cookie (`Secure` in production) with an 8-hour lifetime. Each request is re-checked against the `Admin` document, so deactivating an admin or bumping `sessionVersion` revokes access immediately.
* **Login protection**: bcrypt (cost 12). After 5 failed attempts the account locks for 15 minutes. Unknown emails take the same time as wrong passwords. All attempts are audit-logged.
* **Authorisation**: `SUPER_ADMIN` has full access. `DISTRICT_ADMIN` has read-only access, scoped to `assignedDistricts`.
* **Audit**: every login, import, ALC create/edit/confirm/deactivate is written to `auditlogs` with field-level before/after values.

## Folder structure

```
src/
  proxy.ts                       Session gate for pages and APIs
  app/
    layout.tsx, globals.css      Root layout, theme tokens (navy primary)
    login/                       Sign-in page
    (admin)/                     Authenticated area (layout re-validates the admin)
      alcs/                      ALC list · [id] detail/edit · new
      imports/                   Upload + preview + history · [id] import report
    api/
      auth/{login,logout,me}
      alcs/                      GET list, POST create
      alcs/[id]                  GET detail, PATCH update/confirm, DELETE (deactivate)
      alcs/meta                  Counts + district list for filters
      alcs/import                POST multipart (file, mode, dryRun)
      alcs/export                GET ?format=xlsx|csv (+ list filters)
      imports, imports/[id]      Import history and full reports
  components/                    ui/ (primitives, toast, dialog, badges), layout/, alcs/, imports/
  lib/
    db.ts                        Cached Mongoose connection (safe for serverless)
    env.ts                       Zod-validated server env
    api.ts                       Response envelope, error handling, origin check
    social-links.ts              Facebook/Instagram link normaliser + classifier (pure)
    auth/                        session (jose), password (bcrypt), server (requireAdmin, alcScope)
    validation/alc.ts            Zod request schemas
    client/api.ts                Browser fetch helper
  models/                        ALC, ImportBatch, Admin, AuditLog, Submission, PostMetric,
                                 Verification, DailyTracking, Settings
  services/                      spreadsheet, alc-import, alc-query, alc-mutations, alc-helpers, audit
scripts/                         create-admin.ts, import-alcs.ts
tests/                           social-links.test.ts (unit), alc-import.test.ts (MongoDB integration)
```

## Data model

| Collection | Purpose | Key indexes |
|---|---|---|
| `alcs` | One document per centre. `facebook` and `instagram` subdocuments hold `url`, `raw`, `handle`, `dedupeKey`, `status` (VALID / NEEDS_REVIEW / INVALID / MISSING), `issues[]`, `alternateUrls[]`, `source` (IMPORT/ADMIN) and `adminConfirmed`. `originalImport` keeps every source column verbatim and is never modified. `submissionTokenHash` holds a SHA-256 hash only (Phase 3). | `alcCode` unique · `facebook.dedupeKey`, `instagram.dedupeKey` (partial) · `submissionTokenHash` unique (partial) · `district+isActive` |
| `importbatches` | One per committed import: summary, column mapping, shared-profile groups, and **every row** with its outcome, messages and original values. | `createdAt` |
| `admins` | Admin users. `passwordHash` (bcrypt, `select:false`), `role`, `assignedDistricts`, `canVerify`, `sessionVersion`, lockout fields. | `email` unique |
| `auditlogs` | Append-only admin activity, with field-level changes. | `entityType+entityId+createdAt`, `actorId`, `action` |
| `submissions` *(Phase 3)* | Post link evidence: platform, postType, `normalizedPostUrl`, publishedAt, reported views/reach, Cloudinary evidence, verificationStatus. | `normalizedPostUrl` unique · `alcId+platform+publishedAt` · `verificationStatus+submittedAt` |
| `postmetrics` *(Phase 5)* | Immutable metric snapshots per submission: views and reach kept **separate**, source (member/OCR/admin), OCR output, verification, correction history. | `submissionId+reportedAt` |
| `verifications` *(Phase 4)* | Append-only verification decisions (previous status → new status, notes, rejection reason). | `submissionId+createdAt` |
| `dailytrackings` *(Phase 6)* | One status per ALC / platform / period / date. | unique `alcId+platform+trackingPeriod+trackingDate` (idempotent generation) |
| `settings` *(Phase 6)* | Singleton campaign configuration: frequency, dates, deadline (IST), required platforms, minimum posts. | `key` unique |

## Import process

1. **Parse** the first non-empty worksheet (.xlsx) or the CSV, with every CSV value kept as text so codes are never coerced. The header row is row 1. Empty rows are ignored, and repeated headers are disambiguated.
2. **Map columns** by alias (case/punctuation-insensitive). For example, `Fackbook Link` and `Facebook` both map to the Facebook link. `ALC Code` and `ALC Name` are required. Unmapped columns (Start time, Completion time, …) are kept in the original values.
3. **Analyse each row**:
   * The ALC code is trimmed (and `14210833.0` becomes `14210833`). Missing or invalid codes and missing names become **INVALID_ROW**: not imported, but recorded.
   * A repeated code in the same file becomes **DUPLICATE_IN_FILE**, and only the first occurrence is imported.
   * An existing code is **SKIPPED_EXISTING** (default) or **UPDATED** (`mode=update`). Updates never overwrite links an admin corrected (`source: ADMIN`), and never change `originalImport`.
   * An email of `anonymous` or an invalid address is stored as `null`; the raw value stays in the original data.
   * Facebook and Instagram values go through `lib/social-links.ts` (rules below).
   * **Shared profiles**: the same normalised profile used by different ALC codes, within the file or against the database, is flagged on all of them.
4. **Preview** (dry run) returns the full report without writing anything.
5. **Commit**: `insertMany` (unordered; any race on the unique code is reported per row), applies updates with per-ALC audit entries, then stores the `ImportBatch` and an `ALC_IMPORT` audit entry.

### Link rules (no network calls)

| Input | Result |
|---|---|
| `facebook.com/<name>`, `profile.php?id=N`, `/people/…/N`, `instagram.com/<handle>` | **VALID**, normalised URL (tracking params removed) |
| Bare Instagram username / `@handle` | **VALID** (converted to a URL) |
| Instagram invite text containing `@handle` | **VALID** (handle extracted) |
| `facebook.com/share/<code>` | **NEEDS_REVIEW**: share links can't be resolved without visiting Meta |
| Reel / post / video links (`/share/r/`, `/reel/`, `/p/`, `/posts/`) | **NEEDS_REVIEW**: content, not a profile |
| Several links in one cell | **NEEDS_REVIEW**: the first is used, the rest are kept as alternates |
| Bare Facebook username | **NEEDS_REVIEW**: unconfirmed |
| Email address, plain name, numeric value, generic invite link, other-platform URL | **INVALID** |
| Empty, `No`, `NA`, `-` | **MISSING** |

Admins resolve review items on the ALC page by **editing the link** (it is re-validated and marked `source: ADMIN`) or by
**Mark as checked** (after opening the link; a NEEDS_REVIEW link becomes VALID, and a MISSING link is recorded as "confirmed no profile").
An ALC *requires review* while any link is NEEDS_REVIEW/INVALID, or MISSING/shared and not yet confirmed.

## Initial dataset findings (`Instagram & Facebook Link(1-46).xlsx`)

* `Sheet1`, 46 rows, 10 columns, exactly as described. There is no District column, so district is left empty (not inferred) for admins to set.
* All ALC codes are present and unique. `Name` and `Last modified time` are empty in all rows. `Email` is `anonymous` in all rows.
* Facebook: 17 valid, 25 need review (23 share links, 2 of them reel/video shares; 1 with two URLs; 1 bare username), 3 invalid (2 email addresses, 1 plain centre name), 1 missing (`No`).
* Instagram: 42 valid (including 6 bare usernames converted and 1 handle extracted from invite text), 1 needs review (a Reel link), 3 invalid (an email address, a mistyped code `14.210335`, a generic invite link).
* Two pairs of ALC codes share identical Facebook **and** Instagram profiles: 14210312 / 14210818 (PLANET i.T.) and 14210583 / 14210824 (Sai Technical).
* 32 of 46 ALCs require admin review. Some ALC names look like personal names (e.g. rows 10 and 26); they are imported as given.
