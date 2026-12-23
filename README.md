# DaveUp

Church-based discipleship app. A disciple and a discipler walk together through a repeating cycle: a 12-area baseline assessment, a growth plan, weekly practice and reflection, regular meetings, and a monthly check to see what changed.

Churches register on DaveUp and approve their own members and disciplers. Each church's data is isolated from every other church's at the database level.

> Status: MVP in progress. See [What is built](#what-is-built) and [Not built yet](#not-built-yet).

---

## Contents

- [Stack](#stack)
- [Repository layout](#repository-layout)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Sign-in modes](#sign-in-modes)
- [Database](#database)
- [Backups](#backups)
- [Testing](#testing)
- [What is built](#what-is-built)
- [Spaces, calls and files](#spaces-calls-and-files)
- [DaveUp staff console](#daveup-staff-console)
- [DaveUp Community](#daveup-community)
- [Organizations, Journal, Training and Resources](#organizations-journal-training-and-resources)
- [Install as an app and push notifications](#install-as-an-app-and-push-notifications)
- [Key product rules](#key-product-rules)
- [API overview](#api-overview)
- [Web app](#web-app)
- [Not built yet](#not-built-yet)
- [Conventions](#conventions)
- [Troubleshooting](#troubleshooting)

---

## Stack

| Layer | Choice |
|---|---|
| Language | TypeScript everywhere (npm workspaces monorepo) |
| API | Node 22, Fastify 5, Kysely (typed SQL), Zod validation |
| Database | PostgreSQL 16 with row-level security (one database, `church_id` on every church-scoped row) |
| Web | Next.js 15 (App Router), React 19, Tailwind CSS 3 |
| Shared | `@daveup/shared`: question bank, scoring, cycle rules, request schemas and response types used by API, web and the future mobile app |
| Tests | Vitest (unit tests, plus API integration tests against a real Postgres) |
| Mobile (planned) | React Native / Expo, reusing `@daveup/shared` |

## Repository layout

```
daveup/
├─ apps/
│  ├─ api/                      Fastify API
│  │  ├─ src/
│  │  │  ├─ config.ts           Environment and defaults
│  │  │  ├─ server.ts           Plugins, auth hook, error handler, routes
│  │  │  ├─ index.ts            Starts the server (port 4000)
│  │  │  ├─ db/
│  │  │  │  ├─ migrations/      Forward-only SQL migrations (0001, 0002, ...)
│  │  │  │  ├─ migrate.ts       Migration runner
│  │  │  │  ├─ pool.ts          Owner and app connections, withTenant()
│  │  │  │  └─ types.ts         Kysely table types
│  │  │  ├─ backup/             The nightly backup, and restoring one
│  │  │  ├─ lib/                Auth context, crypto, OTP senders, audit, errors
│  │  │  └─ modules/            auth, church, disciplers (incl. admin), relationships,
│  │  │                         assessments, cycles, plans, meetings
│  │  └─ test/                  Integration tests (core-flow.test.ts)
│  └─ web/                      Next.js web app (member app and Church console)
│     ├─ app/                   Routes (see Web app below)
│     ├─ components/            UI kit, app shell, console shell, relationship panels
│     └─ lib/                   API client, session and guards, labels and formatting
├─ packages/
│  └─ shared/                   Domain rules shared by every client
│     └─ src/                   areas, questions, scoring, cycle, plans, domain, api-types
├─ infra/postgres/init/         Creates the app role and the test database (first boot only)
├─ infra/backup/                Image of the backup service
├─ .github/workflows/           Automatic checks on every pull request
├─ docker-compose.yml           Local Postgres
└─ tsconfig.base.json
```

## Getting started

### Prerequisites

- Node.js 20 or newer (22 recommended)
- Docker Desktop (for local Postgres)

### 1. Install

```sh
npm install
```

### 2. Start Postgres

```sh
npm run db:up
```

Postgres runs on host port **5434** (not 5432 or 5433, to avoid clashing with local installs). On first boot, `infra/postgres/init/01-roles.sql` creates:

- `daveup_owner`: owns the schema and runs migrations
- `daveup_app`: what the API uses for church data; subject to row-level security
- `daveup_test`: a separate database used only by the automated tests

### 3. Run migrations

```sh
npm run db:migrate
```

### 4. Run the API and the web app (two terminals)

```sh
npm run dev:api     # http://localhost:4000
npm run dev:web     # http://localhost:3000
```

Open **http://localhost:3000**. The web app forwards `/api/*` to the API, so the session cookie stays same-origin.

### 5. First use

There is no seed data. Everything is created through the app:

1. Sign in with any phone number (see [Sign-in modes](#sign-in-modes)).
2. Choose **Register a church**. You become its administrator and land in the **Church console**, which shows the church code.
3. Others sign in, choose **I have a church code**, and wait for approval in the console.
4. Members ask for discipler status; the administrator approves it.
5. A member chooses a discipler (or a discipler invites them); both complete the baseline assessment.

## Configuration

The API reads its settings from environment variables. Local development works with no variables set. In production, every value marked "required in production" must be set, or the server refuses to start.

**Env files**

- **API:** copy `apps/api/.env.example` to `apps/api/.env`. The API loads it on start, including for migrations.
- **Web app:** copy `apps/web/.env.example` to `apps/web/.env.local`. Next.js loads it on start.
- **Restart** the server after editing either file.

How they behave:

- **Precedence:** variables already set in your shell or on the host always win over the file.
- **Tests:** they never read `.env`, so they always use the `daveup_test` database.
- **Git:** the real files are ignored; only the `.example` files are committed.

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

| Variable | Default (development) | Notes |
|---|---|---|
| `PORT` | `4000` | API port |
| `OWNER_DATABASE_URL` | `postgres://daveup_owner:daveup_owner_dev@localhost:5434/daveup` | Required in production. Migrations, sign-in, church lookup. Bypasses RLS. |
| `APP_DATABASE_URL` | `postgres://daveup_app:daveup_app_dev@localhost:5434/daveup` | Required in production. All church-scoped requests. Subject to RLS. |
| `AUTH_SECRET` | `local-dev-secret-not-for-production` | Required in production. Hashes sign-in codes and session tokens, and encrypts two-factor keys. Don't change it without reading [Two-factor sign-in](#two-factor-sign-in-migration-0044). |
| `SESSION_DAYS` | `30` | Session lifetime |
| `BREVO_API_KEY` | (unset) | Brevo transactional email. Production needs Brevo or an SMTP server. Without either, development prints emails (and sign-in codes) in the API terminal. |
| `EMAIL_FROM` | `no-reply@daveup.local` | Required in production. Must be a sender verified in Brevo. |
| `EMAIL_FROM_NAME` | `DaveUp` | |
| `APP_URL` | `http://localhost:3000` | Required in production. Public web address, used for links in emails. |
| `APP_TIMEZONE` | `Africa/Lagos` | Time zone for dates written in emails, and for the Monday brief |
| `EMAIL_PROVIDER` | `brevo` if a key is set, else `smtp` if `SMTP_HOST` is set, else `console` | `brevo`, `smtp` (Nodemailer) or `console`. `console` is refused in production. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | (unset), `587` | Any SMTP server through Nodemailer, for example Gmail with an app password (`smtp.gmail.com`, port `465`). With no host in development, a free Ethereal test mailbox is used and the API terminal prints a link to view each email. |
| `NOTIFICATION_WORKER` | `on` | `off` when a separate worker process sends the email queue |
| `OTP_PROVIDER` | `none` (or `termii` if `TERMII_API_KEY` is set) | Phone codes: `termii`, `console` or `none`. See [Sign-in modes](#sign-in-modes). |
| `TERMII_API_KEY` | (unset) | Setting it switches sign-in codes on |
| `TERMII_SENDER_ID` | `DaveUp` | |
| `TERMII_BASE_URL` | `https://api.ng.termii.com` | |
| `TERMII_CHANNEL` | `dnd` | `dnd` (SMS), `whatsapp` or `generic` |
| `ALLOW_PHONE_ONLY_SIGNIN` | (unset) | Must be `true` to run production without sign-in codes |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | (unset) | Sign in with Google. Set both or neither. See [Sign-in modes](#sign-in-modes). |
| `SUPER_ADMIN_EMAILS` | (unset) | Comma-separated emails of DaveUp staff. A person whose **verified** email is listed can open the staff console. See [DaveUp staff console](#daveup-staff-console). |
| `STAFF_TWO_FACTOR` | (unset) | `required`: DaveUp staff must turn on [two-factor sign-in](#two-factor-sign-in-migration-0044) before the staff console opens. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | (unset) | Push notifications to phones and browsers. Off until both are set. See [Install as an app and push notifications](#install-as-an-app-and-push-notifications). |
| `VAPID_SUBJECT` | `APP_URL` (if https), else `mailto:support@daveup.app` | A contact for the push services: an `https://` address or `mailto:`. |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | (unset) | Audio and video calls. Calls are off (buttons hidden) until all three are set. See [Calls](#calls). |
| `STORAGE_PROVIDER` | `s3` if `S3_BUCKET` is set, else `local` in development | Where shared files are kept: `s3` or `local`. `local` is refused in production; with no bucket in production, file sharing is off. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | (unset), `auto` | Any S3-compatible bucket: Cloudflare R2, AWS S3, Backblaze B2. See [Files](#files). |
| `LOCAL_STORAGE_DIR` | `apps/api/.uploads` | Development only: folder for shared files |
| `NODE_ENV` | | `test` switches to the `daveup_test` database; `production` enables secure cookies and the checks above |

The web app has one setting:

| Variable | Default | Notes |
|---|---|---|
| `API_ORIGIN` | `http://localhost:4000` | Where `/api/*` (including the `/api/realtime` WebSocket) is forwarded. Read by `next dev`, and **baked in at `next build`** for `next start`: set it before building. |

## Sign-in modes

**Email (primary).**

- **How it works:** enter your email and receive a 6-digit code (valid 10 minutes). The same step creates the account the first time. There are no passwords.
- **Codes:** stored hashed, 5 attempts allowed, and limited to 5 requests per 15 minutes per address.
- **Verified emails only:** only an email proven with a code identifies an account. Changing your email in the profile needs a code sent to the new address.
- **Sending:** codes go through Brevo, or the API terminal in development.

**Google.** "Sign in with Google" and "Sign up with Google" appear on both pages once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set.

- **How it works:** the API sends the browser to Google (authorisation code with PKCE, state kept in a 10-minute signed cookie) and back to `/api/auth/google/callback`. It then opens a session and continues at `/start`.
- **Accounts:** the first time, a Google account joins the DaveUp account with the same verified email, or creates one and uses the Google name. After that it is found by Google's account id (`person.google_sub`, migration 0008), so changing either email does not lock anyone out. Google accounts whose email Google has not verified are refused.
- **Setup:** in Google Cloud Console, open APIs & Services → Credentials and create an OAuth client ID of type *Web application*:
  - Authorised JavaScript origin: `https://daveup.app`.
  - Authorised redirect URI: `https://daveup.app/api/auth/google/callback`. For local testing, also add `http://localhost:3000/api/auth/google/callback` with `APP_URL=http://localhost:3000`.
  - The OAuth consent screen needs the app name, support email and the `email`, `profile` and `openid` scopes. Publish it ("In production") so anyone can sign in, not only test users.

**Phone (alternative).** Nigerian numbers are accepted as `0803 000 0000`, `+234803...` or `234803...` and stored in E.164 form.

| Mode | When | Behaviour |
|---|---|---|
| `none` | Default while no message service is set up | Phone number only, no code. **Anyone who knows a number can sign in as that person.** Production refuses this unless `ALLOW_PHONE_ONLY_SIGNIN=true`. |
| `termii` | `TERMII_API_KEY` is set | A 6-digit code by SMS or WhatsApp. Codes are stored hashed, expire after 5 minutes, allow 5 attempts, and are limited to 5 requests per 15 minutes per number. |
| `console` | `OTP_PROVIDER=console`, development only | The code is printed to the API server's terminal, never returned over HTTP. Refused in production. |

The web app asks `GET /auth/methods` and shows the code step only when codes are on. Sessions are opaque tokens: an httpOnly cookie for the web, and a bearer token for the mobile app.

## Database

### Tenancy and row-level security

- Every church-scoped table has a `church_id` and a `tenant_isolation` policy.
- Church-scoped requests run through `withTenant(churchId, fn)`. This opens a transaction as `daveup_app` and sets `app.church_id`, so a query cannot read or write another church's rows even if a `WHERE` clause is forgotten.
- With no tenant set, `daveup_app` sees nothing: the policies fail closed.
- `daveup_app` has no access to the session or sign-in code tables, and only selected columns of `person`.
- `daveup_owner` bypasses RLS. It is used only for migrations, sign-in, church registration and code lookup.

### Migrations

- Migrations are plain SQL files in `apps/api/src/db/migrations/`, applied in order and recorded in `schema_migration`.
- They are forward-only and additive: add columns with defaults and new tables, never rename or drop in place. This keeps deployments free of downtime.

```sh
npm run db:migrate                                 # apply new migrations
node node_modules/tsx/dist/cli.mjs apps/api/src/db/migrate.ts --reset   # drop and rebuild (refused in production)
```

| Migration | Adds |
|---|---|
| `0001_core.sql` | Tables: person, sign-in codes, sessions, churches, memberships, discipler status, relationships, assessments and answers, audit log. Also the RLS policies and grants. |
| `0002_cycle_plan_meetings.sql` | Monthly assessment cycles, growth plans, practices and the practice log, weekly reflections, meetings and their records |
| `0003_church_proposals.sql` | Church-suggested pairings: `initiated_by = 'church'`, plus each person's acceptance |
| `0004_email_and_notifications.sql` | Email sign-in (phone optional, verified unique email), email codes, and the `notification` outbox |

## Backups

A service of its own copies the whole database every night at 02:00 Lagos time (migration 0047). Each run:

1. copies the database at one moment in time, without stopping anyone from using DaveUp
2. restores the copy into a throwaway Postgres and compares every table's row count, so a backup that can't be restored is noticed that night
3. encrypts it with a public key ([age](https://age-encryption.org)), uploads it, and checks its size
4. deletes old backups: every one is kept for 14 days, then one a week, up to 35 days

The service can lock backups but not open them. Only the private key can, and it is never on a server. A copy that fails the test restore is still kept, with `-unchecked` in its name, and nothing old is deleted that night.

Each run is a row in `backup_run`. The staff overview shows the last good one. Staff who can manage roles are told once a day, by email and in Activity, when there has been none for 36 hours. This starts after the first run.

**Not covered:** files in the shared files bucket. Turn on versioning at the storage provider if it has it.

### Setting it up

1. Run `npm run backup:key -w @daveup/api`. It prints two keys and saves neither. Keep `BACKUP_PRIVATE_KEY` in a password manager and on paper. **Without it no backup can be opened.**
2. Make a private bucket only for backups, best with a different provider or account from the shared files. Give it an access key that opens nothing else.
3. In the Railway project, add an empty service called `backup`. Railway no longer takes a config file for new services, so set these in its settings: Dockerfile path `infra/backup/Dockerfile`, cron schedule `0 1 * * *` (UTC, 02:00 in Lagos), restart policy Never, and watch paths `infra/backup/**`, `apps/api/src/backup/**`, `apps/api/src/lib/s3.ts` and `package-lock.json`. Leave the root directory empty.
4. Set these variables on it, then connect this repository's `main` branch:

| Variable | Notes |
|---|---|
| `OWNER_DATABASE_URL` | The same as the API's: `${{api.OWNER_DATABASE_URL}}` |
| `BACKUP_PUBLIC_KEY` | From step 1 |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | The bucket from step 2. The region is `auto` unless set. The shared files bucket is refused. For a Railway bucket, use references such as `${{daveup-backups.ENDPOINT}}`. |
| `RAILWAY_DOCKERFILE_PATH` | `infra/backup/Dockerfile` |
| `BACKUP_DIR` | Instead of a bucket: a folder, for trying it on your computer |

5. Run it once (`railway cron run --service backup`), then look for **Last backup** on the staff overview.

One backup can be at most 5 GB after compression.

### Restoring

Restore into a **new, empty** database. The command refuses any other and never overwrites. Do it from a trusted computer, and practise it once before you need it.

```sh
docker build -f infra/backup/Dockerfile -t daveup-backup .
# restore.env holds the BACKUP_S3_ settings, BACKUP_PRIVATE_KEY, RESTORE_DATABASE_URL (the
# empty database) and APP_DATABASE_URL (its password is given to the new daveup_app role).
# Never commit it, and delete it afterwards.
docker run --rm --env-file restore.env daveup-backup npm run --silent backup:restore -- list
docker run --rm --env-file restore.env daveup-backup npm run --silent backup:restore -- latest
```

Then point the API's `OWNER_DATABASE_URL` and `APP_DATABASE_URL` at the new database and restart it. Everything since that backup is lost, so afterwards:

- delete again any account that was deleted after the backup was made, because it is back
- compare payments with Paystack for the missing hours

## Testing

```sh
npm test            # shared unit tests, then API integration tests
npm run typecheck   # all workspaces
```

- **Shared tests** cover scoring, "no occasion yet", gap levels, phone parsing, cycle timing and grace, the question rotation, and progress wording.
- **API tests** (`apps/api/test/core-flow.test.ts`) rebuild the `daveup_test` database and drive the real HTTP API through the whole flow:
  - sign-in, church registration, joining and approvals, and the admin members list and overview
  - relationship consent, the 12-disciple limit, independent baselines revealed together, and ending with a concern
  - row-level security between churches
  - monthly checks, growth plans and meetings
- **Test data:** the tests create their own data in `daveup_test` only. The development database never receives sample data.
- **Backup tests** need Postgres's own programs (`pg_dump`, `initdb`) on the computer.

### Automatic checks

GitHub runs `.github/workflows/checks.yml` on every pull request and on `main`. It uses no secrets.

| Check | What it does |
|---|---|
| Types and shared tests | `npm run typecheck` and the shared unit tests |
| Web build | A production build of the web app |
| API tests (1 to 4 of 4) | The API tests, in four parts at the same time |
| Migrations only added | Fails if a migration already on `main` was edited, renamed or deleted, or if two share a number (`infra/check-migrations.sh`) |
| Backup and restore | Builds the backup image, backs up a real database and restores it (`infra/backup/try.sh`) |

Merging to `main` puts DaveUp live, so an administrator of the repository should require these checks: Settings → Branches → protect `main` → Require status checks to pass.

## What is built

**Member app**
- **Sign-in and onboarding:** phone sign-in, profile, then register a church or join with a church code (pending until approved).
- **Disciplers and relationships:**
  - Members ask for discipler status, and the church approves it.
  - A disciple chooses an approved discipler, or a discipler invites a member. The disciple confirms a disclosure of what will be shared.
- **Baseline assessment:**
  - 60 questions about yourself (Test B) and 60 by the discipler about the disciple (Test A).
  - Answered alone, saved as you go, and revealed together.
  - The comparison shows per-area scores out of 20, gaps, and a suggested starting point.
- **Growth plan:**
  - One to three focus areas, 30, 60 or 90 days, and weekly practices from templates or your own.
  - Both people confirm it. The disciple ticks practice days and writes a weekly reflection that the discipler can read.
- **Meetings:** schedule, a guided 8-step meeting, and a one-minute record (editable for 24 hours) that can schedule the next meeting.
- **Monthly check:**
  - 12 questions each month (the full 60 every third month), answered alone and revealed together.
  - 14 days of grace, and progress described in words.
  - Opens a week before it is due even if nobody visits. If it is late, whoever has not finished is reminded at 3 and 7 days, and the other person is told at 14 days. Nothing is ever locked.
- **Layout and screens:**
  - Responsive: phone layout under 768px, icon rail on tablets, full sidebar on desktop.
  - Home screen with "Me" and "My disciples" views.
  - Assessments hub.

**Church console** (administrators)
- **Overview:** counts, what needs attention, discipleship coverage and the church code.
- **Approvals:** new members and discipler requests.
- **Members:** everyone registered, with roles, discipler, how many people they disciple, and when they joined. Search and filters. Tick members without a discipler to suggest one for all of them at once.
- **Member page:**
  - Edit the department and grant or remove the administrator role (the last administrator can't be removed).
  - Suspend, reinstate or revoke discipler status.
  - Suggest a discipler, or withdraw a suggestion.
  - See the history of admin and discipleship decisions.
  - Remove them from the church.
- **Reports** (Pro and Network, `/admin/reports`): active and new members, messages in spaces, meetings and discipleship totals over 7, 30 or 90 days, compared with the period before, for the whole organization or one space.
  - Counts only. Direct and group chats are never counted, and assessment scores are not shown.
  - A space's report leaves out discipleship and growth practices, which could point at one person in a small cell.
  - Reports members send about content are the second tab (`/admin/reports/received`).
- **Settings:** church details, the administrator's account, and sign out.
- **Cells:** create cells, choose their leaders and members, archive or reopen them. See [Spaces, calls and files](#spaces-calls-and-files).
- **Privacy:** the console shows counts and roles only, never assessment answers or reflections.

**Spaces** (everyone): General, departments, cells, channels and topics, direct and group chats, meetings, check-ins, shared files and voice and video calls. See [Spaces, calls and files](#spaces-calls-and-files).

**DaveUp staff console** (by staff role): verify, suspend and reinstate churches, change plans, find people, give staff roles. See [DaveUp staff console](#daveup-staff-console).

## Spaces, calls and files

Spaces is the chat side of the member app, at `/messages` (migration 0027). Everything stays inside one organization: row-level security enforces it, like everything else.

**Kinds of space**
- **General:** every approved member is in it, led by the administrators. It can't be renamed.
- **Departments:** administrators create them and choose the head, who leads it. A department holds the people whose profile names it, and the database adds and removes them as profiles change. Others can find it under Browse and ask to join; a leader approves or declines. Renaming a department renames it on people's profiles too. Taking it off the organization's list archives its space.
- **Cells:** small groups for fellowship, or projects with an end date. Leaders (approved disciplers and the leaders of a cell or department) and administrators create them. A cell is private, or open to the organization: open cells show under Browse and anyone can join. Leaders can let members add people, and can archive a cell (read only) and restore it. Administrators also manage cells from the Church console (`/admin/cells`).
- **Channels** sit inside a space. A channel includes everyone in the space, or only chosen people (who can join themselves when it is open). A channel can have **topics**: smaller threads of conversation, each with an emoji.
- **Direct and group chats:** any approved member can message any other. A group chat is made from New message by choosing several people. People can leave a group chat.

**Leaders' settings** for a space: description, admins-only posting, threads on or off, reactions on or off, and a picture. A space can have a join code: anyone in the organization who has it joins straight away (`POST /spaces/join-code`).

**Messages**
- Text up to 4,000 characters, links made clickable, editable by the sender for 24 hours.
- The sender can delete their own message. In a space, its leaders and administrators can delete any message. Deleting erases the text (and the file) for good.
- Reactions, replies in a thread, @mentions, pins, saved (Favourite) messages, forwarding, message details (who has it, unless they turned read receipts off) and search across everything you can read.
- **New message** sends one message to several spaces and people at once. Leaders can message a space's members one by one, with merge fields for names and titles ("Pastor", "Sis." and others, as each organization's leaders choose to address someone). It can go now or be scheduled. A scheduled message is checked again when it goes out, so someone who has left or lost their role cannot send from the past. If it can't be sent, the author is told.
- Drafts are kept on the device.
- Unread counts per conversation and in the navigation. People added to a space start "caught up" and can scroll back through the history. People added get an email (if they have email notifications on).

**Meetings.** Leaders schedule a meeting for a space with an agenda (items with minutes and a person), and members answer going, maybe or no. Leaders can nudge people who haven't answered, share the agenda in the chat, and turn on check-in: members enter a 6-digit code at the meeting. The meeting itself is the conversation's own call.

- **Repeating meetings** (migration 0046). Every day, week, month or year, without an end or after a number of meetings. The rule is a `space_meeting_series` row, and each date is an ordinary `space_meeting` with its own answers, agenda and check-in. The API makes dates ahead of time (90 days for daily meetings, a year for the others, and always at least one), so the calendar shows them. The time of day stays the same in `APP_TIMEZONE`. A meeting on the 31st falls on the last day of shorter months. Members get one invitation for the whole series, and the list shows its next date. Leaders can cancel one date or every coming one.
- **Reminders.** The person scheduling picks when everyone is reminded: at the start, 10 minutes, 1 hour or 1 day before, or never. Each member can choose their own times, as many as they like, and for a repeating meeting that covers every date. Nobody is reminded of a meeting they said no to. Reminders arrive in Activity, as a phone notification, and as a banner in the open app.

**Check-ins.** A leader asks everyone in a space one question with set answers (templates included). It appears as a card in the chat. Each answer is private and only the space's leaders see it. Leaders can nudge people who haven't answered, and close the question.

**Your settings** (`/me/chat-prefs`): sounds, mentions, direct messages, meeting reminders, quiet hours (10 PM to 6 AM on the device's clock), online status and read receipts. Each person can also pin, mute, archive or clear a conversation for themselves only.

**Calendar** (`/calendar`, `GET /calendar?from=&to=`, up to 62 days): one month view of the organization's dates, with filters and the chosen day's list. It shows only what the person could already open:
- meetings of conversations they are in, and official events they joined (administrators see all of their organization's)
- classes of courses they take or made
- tasks with a due date in projects, boards and notes of this organization that they can open, whoever has the task
- their own one-to-ones, without the agenda or record, and celebrations people chose to share

Leaders can schedule a meeting from the day they are looking at. It does not sync with Google or phone calendars.

**Leader insight** (`/insight`, from Tools): for disciplers, leaders of cells and departments, and administrators, on every plan but Basic. It shows:

- **Gone quiet:** people they disciple or lead with no sign for 14 days. Signs in a space are messages, meeting check-ins and answers to check-ins; signs from a disciple are practice, reflections, one-to-ones, assessments and messages to the discipler. When a whole space is silent, the space is listed instead of each member.
- **Late monthly checks** of the people they disciple, and who has not finished.
- **Waiting for an answer:** discipleship and join requests, and approvals for administrators.
- **The next 7 days** of meetings and one-to-ones.

It uses only what that leader could already open. It leaves out private channels they are not in, what a person does in other spaces, online status, scores and anything written.

**Weekly leader brief:** the same as counts, without names, by email, push and in Activity. See Clock jobs.

**Celebrations** (`/celebrations`): birthdays and wedding anniversaries that members choose to share. An administrator can let DaveUp send greetings on the morning of the day, in that administrator's name.

**Realtime.** Each browser tab keeps one WebSocket to `/api/realtime` (forwarded by Next.js like the rest of `/api`, so the session cookie works). The API publishes events with Postgres `NOTIFY`, inside the transaction that made the change, so nothing is announced for a change that rolled back. Every API instance `LISTEN`s and forwards events to the people connected to it, so it scales across instances with no Redis. Events carry ids and names only: clients fetch content over HTTP, where access is checked.

### Calls

Voice and video calls in any conversation, through [LiveKit](https://livekit.io): up to 100 people, screen sharing on desktop, mute and camera controls, and a minimised view so people can keep chatting.

- Starting a call posts a call message and rings the other members. A one-to-one call stops ringing after 45 seconds, and ends when either person hangs up or the other declines.
- A group call carries on until everyone has left. The API checks LiveKit every 30 seconds, so a call ends even if someone just closes the tab.
- **Mixer** (the sliders button in a call). *Audio*: a fader, mute, solo and left/right for each person, a channel that moves everyone except leaders, a master, live meters, and what your microphone sends (speech or music). *Video*: five layouts, what to show while a screen is shared, names and mirroring. Both change only your own call. *Host*, for leaders of a group call: mute all, lower hands, spotlight someone for everyone, and lock the room.
- **Locked calls.** New people wait until a leader lets them in or turns them away. Leaders, and anyone who was already in the call, can always come back. The API holds the door: nobody waiting is given a LiveKit token.
- **Breakout rooms** (*Host* in the mixer, migration 0046). A leader picks 2 to 20 rooms, assigns people at random or one by one, and starts them. Each room is a LiveKit room of its own, and people are moved without leaving the call. Members can enter only their own room and may step back to the main call. Leaders can visit any room, move people, and close the rooms, which brings everyone back. The API signs the token for each room, and the call stays open while anyone is in any of its rooms. In-call chat, spotlight, raised hands and mixer levels belong to one room.
- **Background blur** (*Video* in the mixer, "Ready to join?", and online event meetings). It is done in the browser with LiveKit's track processor and MediaPipe (`apps/web/components/call/blur.ts`), and the choice is kept on that device. Someone who chose blur is never sent out unblurred: the blur starts before the camera is published, and if it can't start the camera stays off. The files come from this site, not a third party: `next.config.mjs` copies the engine from `node_modules` to `public/vision/<version>/` (ignored by git), and Google's selfie segmentation model (Apache 2.0) is in `public/vision/`. Browsers without WebGL 2, `VideoFrame` or SIMD can't blur, and most of them don't see the switch.
- Call sound plays as usual until someone moves a mixer control. It then goes through Web Audio (`apps/web/components/call/desk.ts`), which is the only way to change levels on an iPhone.
- The API signs a short-lived LiveKit token per person (no LiveKit SDK on the server). The browser downloads the LiveKit client only when a call starts.

**Set up:** create a project at [cloud.livekit.io](https://cloud.livekit.io) (free tier) or self-host LiveKit, then set `LIVEKIT_URL` (`wss://…`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` on the API.

**Local development:** run a LiveKit dev server with `livekit-server --dev --bind 127.0.0.1 --node-ip 127.0.0.1`, then set `LIVEKIT_URL=ws://localhost:7880`, `LIVEKIT_API_KEY=devkey` and `LIVEKIT_API_SECRET=secret`. On a Mac, run the native binary (`brew install livekit`), not Docker: Docker Desktop's networking breaks WebRTC media between the browser and the container.

### Files

Share files and documents (up to 50 MB each) in any conversation: attach, drag and drop, or paste. Images show in the chat. PDFs, video and audio open in the browser; anything else downloads. HTML, SVG and other active content is always downloaded, never shown. Each conversation's **Files** tab lists everything shared there, and Spaces' **Files** view lists recent files from all of them.

- The browser uploads straight to the bucket with a signed link valid for 15 minutes. The API then checks the stored size before posting the file.
- Downloads go through `/api/files/:id/download`, which checks that the person is in the conversation, then redirects to a signed link valid for 5 minutes.
- Object keys are made from ids only (`church/conversation/file`). Uploads that are never confirmed are removed after a day.

**Set up (Cloudflare R2 example):**
1. Create a bucket and an R2 API token with read and write access to it.
2. Set `S3_ENDPOINT=https://<account id>.r2.cloudflarestorage.com`, `S3_REGION=auto`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` on the API.
3. Add a CORS rule to the bucket so browsers can upload from your site:

```json
[{ "AllowedOrigins": ["https://daveup.app"], "AllowedMethods": ["PUT", "GET", "HEAD"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
```

For AWS S3 use `S3_ENDPOINT=https://s3.<region>.amazonaws.com` and the bucket's region. In development, files go to `apps/api/.uploads` (ignored by Git).

## Plans and billing (Paystack)

Pricing is **per leader** (a person who disciples others; migration 0012). Each leader seat includes 12 members; extra members come in packs of 12 for ₦1,800 a month. Yearly billing charges 10 months.

| Plan | Price per leader | Minimum leaders | Bought |
|---|---|---|---|
| Basic | Free: 1 leader, up to 3 members | 1 | Online |
| Pro | ₦5,000 a month, ₦50,000 a year | 5, in groups of 5 | Online |
| Campus | ₦2,500 a month, ₦25,000 a year | 10, in groups of 5 | Talk to us (staff set it, once the fellowship is verified) |
| Network | From ₦4,000 a month (₦3,500 from 500, ₦3,000 from 2,000), annual | 100 | Talk to us (staff set it; 0 seats = no limit) |

A new Pro plan starts with 5 leaders; more can be added in groups of 5 once it is active. Paid seats never go below the leaders an organization has (`SEATS_IN_USE`). Member packs are no longer sold online (staff can still set them).

**Standard is retired** (migration 0031, December 2026): Standard subscriptions moved to Pro at the same ₦5,000, keeping their seats, and Pro subscriptions renew at ₦5,000 instead of ₦6,500. Older subscriptions can keep a number of leaders that is not a multiple of 5; their next change rounds up to a group of 5. Official events (group training) need Pro, Campus or Network.

**Coupons (migration 0014):** DaveUp staff create codes in the staff console (Coupons): a percentage or a Naira amount off the first payment or a number of payments, with an optional expiry date and usage limit. Each organization can use a code once. A code that covers a whole payment starts or renews the plan without a payment page.

**Migration 0032:**
- **Coupons for chosen plans:** staff can limit a code to Pro, Campus or Network. Choosing none means every paid plan.
- **Saved code:** an administrator can save a code in **Plan and billing**. It comes off the next payment, whether that is a checkout or an automatic renewal, and is then cleared. A typed code that doesn't apply stops the checkout with the reason. A saved code that doesn't apply is skipped with a note, so it never blocks a payment.
- **Billed or Complimentary:** when staff set a plan by hand, they mark it **Billed** (paid outside the app under an agreement, such as Campus or Network) or **Complimentary** (free from DaveUp, such as a pilot). Grants made before 0032 count as Complimentary. There is no revenue report yet; the flag is there for one.

"Members" are people in a current discipleship relationship as the disciple; "leaders" are approved disciplers. Departments and cells are unlimited on every plan. Owners and admins who only manage settings do not use a seat. AI drafts are not sold yet. Prices and limits are in `packages/shared/src/billing.ts`.

**Storage (migration 0040).** Basic includes 1 GB, Pro and Network 5 GB per leader, and Campus 2 GB per leader. A Network without a seat limit has no storage limit.

- **What counts:** files in the organization's chats and spaces, and its own Library and Academy files while something uses them. Journal files, and event materials uploaded from a person's own files, belong to that person, who has 1 GB of their own.
- **When it is full** (`STORAGE_FULL`): no new files can be shared. Messages still work and nothing is deleted. `assertStorage` in `lib/limits.ts` checks each upload under a per-organization lock, and holds the room for an hour while the upload runs.
- **Extra storage:** packs of 30 GB for ₦3,000 a month (₦30,000 a year), on every plan including Basic. Packs are part of the subscription: more start now with credit for unused time, fewer start at renewal. Coupons do not apply to storage on Basic. For arranged plans (Campus, Network) staff set the packs. In a Network, packs go to the owner's own organization.
- **Manage storage** (`/admin/storage`): how much each space uses, the total for private chats, and the largest files in spaces the administrator is in, which they can delete.
- Administrators are told at 90%, at most once in 30 days.

- **Limits** only stop new additions: approving a discipler (a leader), accepting a disciple (a member) and sharing a file. Nobody already in loses access.
- **Checkout:** the administrator chooses a plan under **Billing** in the church console and pays on Paystack's own page by card, bank transfer or USSD. A payment is applied once, after Paystack confirms the exact amount. Confirmation comes when the administrator returns to `/admin/billing/return`, or through the webhook, whichever is first.
- **Changes:** anything that adds leaders, member packs, storage or a bigger plan, or moves to yearly, is paid now, with credit for the unused part of the current period. Smaller plans and cancellations take effect when the paid period ends.
- **Renewals:** a background job in the API (every 5 minutes) charges the saved card when a period ends. Churches without a card get an email 3 days before. A failed or unpaid renewal starts 14 days of grace, with a daily retry; after that the church returns to Basic. Staff grants with an end date also return to Basic when they end.
- **Emails:** receipts, payment problems and the end of a plan go to church administrators even if they turned notifications off. "Talk to us" enquiries go to DaveUp staff.

**Set up:**
1. In the Paystack dashboard, copy the **secret key** from Settings → API Keys & Webhooks. Use `sk_test_…` while testing and `sk_live_…` for real money. Set it as `PAYSTACK_SECRET_KEY` on the API.
2. On the same page, set the **Webhook URL** to `https://daveup.app/api/billing/paystack/webhook`.

Without a secret key, online payment is off: the billing screens show plans and usage, and ask churches to contact DaveUp.

### Paid access to join (migration 0041)

Pro and Network organizations that DaveUp has verified can charge new members once, before admitting them (`/admin/access`, from Settings). The money goes straight to the organization's own bank account through a Paystack **subaccount**; DaveUp never holds it.

- **Payout account:** an administrator picks a bank and enters the account number, and confirms the name Paystack finds. DaveUp keeps the bank, the name and the last 4 digits. Every administrator is emailed when the account is set or changed. Account lookups are limited to 10 an hour per organization, counting the one made on saving.
- **Joining:** people see the fee and the refund terms before they ask to join, then pay on Paystack's page. Paying does not let anyone in: an administrator still approves, and cannot approve someone who owes the fee without waiving it. People already waiting when a fee is turned on do not owe it, a later change of price does not affect them, and someone who has paid before is not charged again.
- **When the plan or verification ends,** or paid access is turned off, joining is free again.
- **Confirming:** as for plans, a payment counts once, after Paystack confirms the exact amount (`/pending/paid`, the same webhook, or the 5-minute background job).
- **Refunds** are the organization's to make, from its own account. It then records them under Payments (`/admin/access/payments`), and the person is told. Declining someone who paid tells them to ask the organization.
- **Fees:** Paystack's charge comes out of the organization's part. `MEMBER_FEE_PERCENT` (0 to 20, default 0) is DaveUp's share, shown to administrators before they turn paid access on.

The same Paystack secret key and webhook are used; subaccounts must be allowed on the Paystack business.

### Paid courses and Library items (migration 0042)

The same organizations can sell their own courses and Library items, paid into the same payout account. DaveUp's own content is always free.

- **Price:** ₦500 to ₦1,000,000, with access for 6 months, 12 months or no end date, and refund terms. A course has a Price step; a Library item has the same fields on its form. Instructors price their drafts, and only administrators change the price of a published course (audited). `GET /teach/selling` says whether the organization can charge, and what is missing. A new price applies to new buyers only.
- **Before buying,** people see the outline or description, the price and the refund terms. A course's video and reading lessons can be free previews. The API leaves out the text, links, transcripts, quizzes and files of anything not bought, and refuses the file download. A paid Library file can't be put in someone's notes before they buy it, or used as event material.
- **Buying** (`POST /purchases`, then Paystack, then `/purchases/paid`) opens the item as soon as Paystack confirms the exact amount, and enrols course buyers at once. So a paid course can't also approve each request. A full class can't be bought; if it fills while someone is paying, they join the waiting list. They can take a refund instead.
- **When access ends,** the item closes, but notes, progress and certificates are kept. Buying again reopens the same place.
- **Already in:** people who joined a course while it was free stay in free.
- **Refunds:** recording one under Payments closes the item at once. A course place goes to the next person waiting. Someone who finished keeps their certificate.
- **Protecting buyers:** something with current buyers can't be deleted or unpublished (`HAS_BUYERS`). Close or archive the course, or take the Library item off sale (`PUT /resources/:id/off-sale`), which hides it from everyone but its buyers.
- **When the plan or verification ends,** nothing new can be bought. Buyers keep what they have, and paid items stay locked to everyone else.

### Organization admin tools (migration 0045)

- **Invite people from a list** (`/admin/invites`): upload a CSV (or type people in) with emails and, if you like, names and departments. The console shows who will be invited and who is left out before anything is sent.
  - Everyone gets an email with a link that works for 30 days. Nobody is a member until they accept. With the invited email address, verified, they are approved straight away; with any other account (a forwarded link) it is a normal request. A fee to join still applies.
  - Someone invited who joins with the organization code instead is approved too.
  - "No thanks" works without an account, and stops that organization inviting the address again. Only a hash is kept for this. Addresses are cleared once an invitation is answered or cancelled, and 30 days after it expires.
  - Limits: 500 people in a list, and 50 invitations in 24 hours (1,000 once DaveUp has verified the organization). Emails go out in the background, up to about 100 a minute, and are tried again if they fail. Check your email provider's daily limit before a large import.
- **Activity log** (`/admin/log`, from Settings): who changed what, newest first, by group. Only the actions listed in `packages/shared/src/org-log.ts` are shown, so **add new audit actions there** if administrators should see them. Assessments, plans, discipleship meetings and DaveUp's own notes never appear. DaveUp staff are shown as "DaveUp staff".
- **Change the organization code** (Settings): the old code, and links and QR codes made with it, stop at once. Members, requests and email invitations stay.

### Two-factor sign-in (migration 0044)

Anyone can add a second step to their sign-in at `/account/two-factor`: a 6-digit code from an authenticator app (TOTP, RFC 6238), after the email code, phone or Google. Recovery codes (10, each works once) replace a lost phone.

- **Signing in:** the first step opens a session marked `pending` for 10 minutes. It can do nothing but `POST /auth/two-factor`, which swaps it for a new, full session. Sign-in answers with `twoFactor: true` when this step is needed.
- **Turning it on** signs out the person's other devices. New recovery codes and turning it off need a code. People are emailed when it is turned on or off, when a recovery code is used, and after 10 wrong codes.
- **Wrong codes:** 10 in 15 minutes for each person, on all devices together. Recovery codes still work after that, so nobody can lock someone out.
- **For administrators:** an organization can require it (`PUT /admin/two-factor`, in Settings, by an administrator who has it on). An administrator without it is treated as a member until they turn it on, and it can't be turned off while it is required.
- **For DaveUp staff:** set `STAFF_TWO_FACTOR=required`. Staff without it can't use the staff console until they turn it on.
- **Locked out** (no phone and no recovery codes): staff with account access reset it in People & staff after checking who the person is. The reason is in the audit log, and the person is signed out everywhere and emailed. Only a Super Admin can reset a Super Admin.
- **`AUTH_SECRET` encrypts the app keys.** Changing it breaks everyone's authenticator and recovery codes, so clear the `two_factor` table when you do.

### Your data: download and delete (migration 0043)

Anyone signed in can do both at `/account/data` (from Account settings, Tools or the console's Settings), also with no organization.

- **Download:** `GET /me/export` sends a ZIP with pages to read, the same as JSON, and the person's own files. It has what they wrote and what is recorded about them, not other people's messages, answers or notes. At most 5 an hour. It is written as it is sent, so nothing is stored.
- **Delete:** they type DELETE and enter a code sent to their verified email (or their phone, when SMS codes are on). The account is deleted 14 days later (`DELETION_WAIT_DAYS`). It works as usual until then, with a notice on every screen and **Keep my account**. They are emailed when they ask, 3 days before, if they keep it, and when it is done.
- **What must be settled first:** an only administrator of an organization with other members makes someone else an administrator; the owner of a network hands it over; DaveUp staff lose their staff role. This is checked again on the day. If something is in the way, deletion moves by 7 days and the person is told.
- **Erased:** profile, sign-in details, journal and files, goals, assessments and plans about them, reflections, course work, certificates, support messages, and the projects, boards and notes they own. Their name is also removed from messages like "Ada joined", mentions, and other people's Activity.
- **Kept, as "Former member":** messages and files in chats, what they made for an organization, attendance, payments, safety reports, the audit log, and what they answered about people they discipled. The emptied `person` row stays because these point to it.
- **An organization with nobody else in it** closes: it is unlisted, its join code changes, and its plan is not renewed.
- **A new table with a person in it** must say what happens to it: `account.test.ts` fails until it is erased in `modules/account.ts` or listed as kept. Add it to `modules/account-export.ts` too.

The work is done by the clock (`deleteDue`), one account per transaction. If storage is down, nothing is saved and it is tried again.

### Network (migration 0033)

A Network puts several organizations under one owner with one pool of leader seats. DaveUp staff put the owner on the Network plan (Talk to us); its leader seats are the pool, and 0 means no limit. The owner's administrators manage it at `/admin/network`; it also appears in the console sidebar for Network organizations and on Plan and billing.

- **Invitations:** the owner invites an organization by name and its administrator's email. The email has a link (`/network/join?token=…`, valid 30 days) that the owner can also copy. That administrator opens it signed in and picks which of their organizations joins. An organization that pays for its own plan online must cancel it first, and one already in a network must leave that network first.
- **Seats:** the owner starts with the whole pool. Seats given to an organization (when it joins or by **Change seats**) come from free seats first, then from the owner's spare seats. Nobody gets fewer seats than the leaders it has. A branch's limits follow its seats, and it cannot buy seats itself (`IN_NETWORK`).
- **Leaving:** a branch asks to leave from Plan and billing, and the owner approves it or keeps it. The owner can also remove a branch. A branch that leaves keeps its members and spaces and returns to its own plan (Basic unless it has one), and its seats go back to the pool. This is blocked when it would take the network below 5 organizations; the owner itself can't leave.
- **Privacy:** the owner sees names, seat counts, leaders in use and member totals only, never journals, prayer requests, assessment answers or messages.
- **Report across organizations:** members, new members, leaders and seats for each organization over 7, 30 or 90 days (`GET /network/report`). Nothing about what people do in a branch.
- **Changes** (invitations, joins, seat moves, leave decisions) are listed on the dashboard under Recent changes. Owners and branches are told about joins and leave decisions by email and in Activity.
- **When the Network plan ends,** every branch returns to its own plan. Staff can't shrink the pool below what the organizations need (`POOL_ASSIGNED`), or give a branch its own plan while it is in a network.

## DaveUp staff console

The staff console (`/staff`) is for DaveUp's own team, not churches.

- **Overview:** churches by status, people, members, cells, messages, calls and storage used, and when the last good [backup](#backups) was made.
- **Churches:** search and filter. Verify a new church, suspend it (a reason is required), or reinstate it. A suspended church's members see "Access paused" and the API refuses their requests; nothing is deleted. The church's administrators are emailed on verify, suspend and reinstate. Change the plan.
- **People & staff:** find anyone by name, email or phone, and choose each staff member's role (or "Not staff"). Staff need a verified email.
- **Roles:** the built-in roles and any custom roles, with what each one allows.
- **Sales leads:** every "Talk to us" request becomes a lead (New, Contacted, Won, Lost), with the organization's message, contact details and staff notes. A second request from the same organization is added to its open lead instead of making a new one. DaveUp staff are still emailed about each request.
- **Announcements:** updates from DaveUp to the people who use it (see below).
- **Community:** reports with Remove, Remove and warn, or Dismiss; questions waiting for DaveUp; ideas by votes; What's new (see [DaveUp Community](#daveup-community)).
- **Activity:** every staff action, newest first. Everything is in the audit log.

Staff see who belongs where and how much DaveUp is used. They never see message text, files, assessment answers, reflections or meeting notes.

**Roles and permissions (migration 0034).** Each staff member has one role (`person.staff_role_id`), and a role is a set of permissions. The API checks them on every staff route and the console hides what a role can't use.

| Permission | Allows |
| --- | --- |
| `tickets` | Support inbox |
| `acct` | Look up organizations and people, rename organizations |
| `plans` | Set plans, coupons, sales leads |
| `billing` | Billing views, coupons, sales leads |
| `safety` | Suspend and reinstate organizations |
| `verify` | Verify organizations |
| `mod` | Reports about people and content, Community moderation, answering Community questions as DaveUp |
| `learn` | DaveUp training and library |
| `stats` | Visits and marketing figures |
| `roles` | Staff roles and who has them, the staff activity log |
| `draft` | Write announcements |
| `approve` | Approve, send back and unpublish announcements someone else wrote |
| `ideas` | Community idea status and What's new |
| `ads`, `music`, `tech` | Reserved for features not built yet |

- Eleven built-in roles: Super Admin (everything), Support Agent, Support Lead, Billing and Finance, Safety, Community Manager, Moderator, Technical, Content, Partnerships and Analyst. Built-in roles can't be changed or deleted; custom roles can be made, edited and deleted (not while someone has the role).
- Someone with `roles` can only give, change or remove roles whose permissions they hold themselves, and never their own.
- There must always be at least two Super Admins (`MIN_SUPER_ADMINS`); the last two can't be moved to another role.
- Emails about new reports, support messages and sales enquiries go to staff whose role covers them.
- No permission opens journals, prayer requests, assessment answers or chats.
- Migration 0034 replaced the old `person.is_super_admin` flag: everyone who had it became a Super Admin.

**Announcements (migration 0035).** Staff with `draft` write one: a title (up to 60 characters), a message (up to 200), a type, where it shows, who it is for, when it goes out and how long it stays (1, 7 or 30 days). A second staff member with `approve` approves it or sends it back with a note; nobody approves their own, Super Admins included. The writer can change or withdraw it until it is approved. Anyone with `draft` or `approve` can unpublish a live or scheduled one at once.

- **Types:** Info (blue), Important (amber) and Critical (red). Critical notices always show on Home, can't be closed with ×, need Got it, and send one push alert to the audience when they go live (the clock worker checks every 15 seconds). Info and Important send no alert.
- **Where:** a card on Home (one at a time: Critical first, then Important, then the newest) and the Announcements page (`/announcements`, also in Tools). A closed card stays on the page until the announcement ends. Closing is remembered per person, on every device.
- **Who:** everyone (people in no organization too), one organization, leaders and admins or members (in any organization the person is approved in), or organizations on one plan. The composer shows how many people that reaches today.
- The staff list shows how many people closed the Home card, or pressed Got it for Critical notices.

**The first staff member:** set `SUPER_ADMIN_EMAILS=you@example.org` on the API and sign in with that email. People named there are always Super Admins and can't be changed from inside the app; others get their roles in the console. Staff who are not in a church land in the staff console after signing in; staff who are church members reach it from the sidebar or Account settings.

## DaveUp Community

Everyone signed in, with or without an organization, at `/community`: a card on Resources (For you) for everyone, and a row in Tools. Migration 0036. It crosses organizations, so it runs on the owner connection.

- **Ideas:** suggest one (title up to 70 characters, details up to 300), with similar ideas shown while typing. Your own vote is added. At most 3 of your ideas can wait for review at once. Vote, comment, sort by Top or New. Staff with `ideas` set the status (Under review, Planned, In progress, Shipped, Declined) with an optional note; the author and everyone who voted are told.
- **Help:** search, ask (similar solved questions are shown while typing), answer. The asker marks the answer that solved it. Staff with `tickets` or `mod` answer as DaveUp Support (shown as verified) and verify good answers from others. The staff Questions tab lists questions with no solution and no DaveUp answer. The asker is told about each new answer.
- **Chat:** one moderated conversation for everyone, newest first, refreshed every few seconds. At most 5 messages a minute.
- **What's new:** release notes staff with `ideas` post, with New, Improved and Fixed items.
- **Rules:** people agree to the community rules once before they post, vote or comment. Reading needs only a sign-in. Names show as first name and initial.
- **Report, hide, delete:** anyone can report something (it goes to DaveUp moderators, and the server records who wrote it) or hide it for themselves; you can delete what you wrote. Staff with `mod` remove it, remove it and warn the author (an email that always sends, and a warning count moderators see), or dismiss the report; one decision closes every report about the same post. Moderators can also remove posts directly from the ⋯ menu. Removed posts stay in the database for the audit trail.
- Limits: 5 questions a day, 20 answers or comments an hour.
- Announcements, the library (Learn) and Contact DaveUp (the support thread) are linked from the top of the page.

## Organizations, Journal, Training and Resources

The member app has five sections: **Home** (discipleship and assessments), **Spaces** (at `/messages`), **Journal**, **Resources** and **Tools**. On phones, a top bar holds the organization switcher, the console (admins and staff) and the account.

**Several organizations, one account (migration 0011).**
- One email or phone can belong to many organizations. Each signed-in session remembers which one it is looking at (`session.active_church_id`); `POST /me/organization` switches. Every request still runs inside one organization, so chats, cells, calls and people lists never cross between them.
- Join with a code, an **invite link** (`/join?code=CODE`) or a **QR code** (admins find both on the console overview), or by **organization search** (name or city). Admins can hide their organization from search in Settings. Every join waits for an administrator's approval. Someone who opens an invite link before signing in is brought back to it afterwards.
- **Blocking** (`/blocks`) works both ways and across organizations: no new chats, messages, files or calls between the two, and each drops out of the other's people list. Shared cells are unchanged. Manage blocked people in Account settings.

**Calls.** In cells, only leaders start a call: the cell's leaders, approved disciplers in the cell and organization administrators. Anyone in the cell can join. Leaders can mute one person or everyone else (people can unmute themselves). Everyone can send reactions. Calls hold up to 100 people; the grid pages, with whoever is speaking first. Video is shown whole (not cropped). Tap a person to enlarge them. Your own window can be dragged to any corner or hidden.

**Journal (migration 0009).** Private entries that belong to the person, not an organization. Any entry can be shared with the discipler in one of their relationships, and unshared again; disciplers read shared entries in the relationship's Journal tab. Sharing ends when the relationship does.

**Training and Resource Centre (migration 0010).** Content is DaveUp's (every organization sees it; DaveUp staff add it) or an organization's own (its members see it; its administrators add it). The library is open to everyone signed in: people in no organization see DaveUp's items. Courses still need an organization. Resources are documents (uploaded to the same storage as chat files), videos (YouTube and Vimeo play inline) or links, in categories. Courses are lessons with text, a video and a handout; they stay drafts until published, and each person's progress is kept.

## Email notifications

Events queue a row in the `notification` table **in the same transaction** as the change, so nothing is lost and nothing is sent for a change that rolled back. A background sender in the API process (`lib/notify.ts`) delivers the queue through Brevo:

- **Timing:** it runs every 5 seconds.
- **Scaling:** rows are claimed with `SKIP LOCKED`, so several API servers can share the queue.
- **Retries:** after 1, 5, 30 and 120 minutes, then the row is marked `failed`.
- **Skipping:** people with no verified email, or with notifications turned off, are skipped.

| Event | Who gets it |
|---|---|
| Someone asks to join / asks for discipler status | Church administrators |
| Membership approved, discipler status decided | That person |
| Discipleship request, invitation or church suggestion | The person asked (both for a suggestion) |
| Accepted, results ready, plan proposed / started | The other person / both |
| Meeting scheduled, monthly check open | The other person / both |
| Monthly check 3 or 7 days late | Whoever has not finished it |
| Monthly check 14 days late (end of grace) | The other person |
| Weekly leader brief, Monday morning | Disciplers, space leaders and administrators with something to look at |
| Relationship ended | The other person (never the reason or a concern) |

Emails contain names and a link only. They never include scores, answers, reflections or meeting notes. People switch them off under Account settings.

**Clock jobs.** A second loop in the API process (`lib/worker.ts`, every 15 seconds) sends scheduled messages, meeting reminders and celebration greetings. Every hour it adds the next dates of repeating meetings. Every 10 minutes it also runs the monthly check job (`remindChecks` in `modules/cycles.ts`):

- **Opening:** it opens checks that are within a week of being due for active pairs, which sends "monthly check open".
- **Reminders:** each reminder step is recorded on the cycle (`assessment_cycle.reminder_step`, migration 0029) and claimed before sending, so it goes out once even with several API servers.
- **Catching up:** a check several steps behind sends only the latest step.
- **Skipped:** paused and ended relationships get nothing.
- **Weekly leader brief** (`sendBriefs` in `modules/insight.ts`): on Mondays from 07:00 in `APP_TIMEZONE`. Each leader is claimed once a week per organization (`leader_brief`, migration 0039). Nobody gets one with nothing in it, and a leader can turn it off under Tools, Notifications.
- **Where it runs:** in every API process. There is no switch to turn it off; `NOTIFICATION_WORKER=off` stops only the email sender.

## Install as an app and push notifications

DaveUp is a Progressive Web App: people add it to their phone's Home Screen and it opens full screen, like an app.

- **Installing:** the manifest is `apps/web/app/manifest.ts`; the installed app opens `/home`. On phones, a card on the homepage and on Home explains how to install it on that phone:
  - Android (Chrome, Edge, Samsung Internet): an Install button.
  - iPhone and iPad: Share, then Add to Home Screen.
  - Inside another app's browser (Instagram, Facebook…): open the page in the phone's browser first.
  - The × hides the card until the page is reloaded. Account settings always has the same options.
- **Service worker** (`apps/web/public/sw.js`): an offline page when there is no connection, and cached build files. It never caches pages or API answers, which hold people's own data. It is registered in production builds only (set `NEXT_PUBLIC_SW=on` to try it in development). Bump `VERSION` in it when its caching changes.
- **Push notifications** (migration 0030, `lib/push.ts`): people turn them on per device, from the card on Home (once installed) or Account settings.
  - Everything in Activity is pushed too, with the same words.
  - New messages are pushed following the same rules as the sound in the app: not for muted conversations or spaces set to mentions only (mentions come as their own notification), not for direct messages when "Direct messages" is off, and silently during quiet hours.
  - A subscription belongs to the session that turned it on: signing out stops it, so a shared phone stops showing the last person's messages.
  - Pushes are queued in the same transaction as the change and sent every 2 seconds. A device the push service reports gone is forgotten, as is one that fails 5 times in a row.
  - On iPhone, push works only in the installed app (iOS 16.4 and later).
- **Set up:** make a key pair once with `npx web-push generate-vapid-keys` and set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` on the API. Keep them: new keys stop every existing subscription, and people have to turn notifications on again.

## Key product rules

These are enforced in the API and the database, not only in the UI.

| Rule | Where |
|---|---|
| A discipler has at most 12 places; accepted, active and paused relationships each use one | `relationships.ts` (row lock on discipler status) |
| A church can suggest a discipler, but nobody is paired without agreeing: both people accept and the disciple confirms disclosure | `admin-members.ts`, accept route |
| A church always keeps at least one administrator; removal ends church access only, never the account | `admin-members.ts` |
| A disciple has one current discipler | Unique partial index `relationship_one_primary` |
| The disciple must confirm what the discipler will see | `CreateRelationshipSchema`, accept route |
| Answers are visible only to the person who wrote them | `requireOwnAssessment` returns 404 to anyone else |
| Results appear only when both have finished | `progressPoints`, comparison route |
| "No occasion yet" is left out of the area score | `scoreAreas` in `@daveup/shared` |
| A self-assessment can be reused as a baseline within 30 days; monthly checks never count as baselines | `linkBaselinesAndActivate` |
| Plans, practice and reflection open only when the relationship is active; meetings from acceptance | `party.ts` |
| Only the disciple ticks practice and writes the reflection | `plans.ts` |
| A missed check never locks anything or ends a relationship | `cycles.ts` (`ensureOpenCycle`) |
| Progress is described in words, never as a total score | `describeProgress` |
| Every decision is written to the audit log | `lib/audit.ts` |

## API overview

All routes return JSON. Errors look like `{ "error": { "code": "...", "message": "..." } }`.

| Area | Routes |
|---|---|
| Health | `GET /health`, `GET /ready` |
| Auth | `GET /auth/methods`, `POST /auth/email/request`, `POST /auth/email/verify`, `POST /auth/phone`, `POST /auth/otp/request`, `POST /auth/otp/verify`, `POST /auth/two-factor`, `POST /auth/logout` |
| Organization admin tools | `GET/POST /admin/invites` (`check: true` only says what would happen), `POST /admin/invites/:id/resend`, `DELETE /admin/invites/:id`, `GET /invites/lookup?token=`, `POST /invites/{accept,decline}`, `GET /admin/log?group=&before=`, `POST /admin/organization/code` |
| Two-factor | `GET /me/two-factor`, `POST /me/two-factor/{setup,enable,recovery-codes,disable}`, `GET/PUT /admin/two-factor`, `POST /staff/people/:id/two-factor/reset` |
| Me and church | `GET/PATCH /me` (name, `notifyEmail`), `POST /me/email/request`, `POST /me/email/verify`, `PATCH /me/participation`, `POST /churches`, `GET /church`, `GET /churches/lookup?code=`, `POST /churches/join`, `GET /members/search?q=` |
| Your data | `GET /me/data`, `GET /me/export`, `POST /me/deletion/code`, `POST/DELETE /me/deletion` |
| Disciplers | `POST /discipler-status/request`, `GET /disciplers` |
| Admin | `GET /admin/overview`, `GET /admin/approvals`, `GET /admin/members`, `GET/PATCH /admin/members/:id`, `POST /admin/members/:id/{approve,reject,remove}`, `POST /admin/discipler-status/:id/{approve,reject,suspend,revoke,reinstate}`, `POST /admin/relationships` (suggest a discipler), `POST /admin/relationships/:id/withdraw`, `GET /admin/report?days=&spaceId=` |
| Relationships | `GET /relationships`, `GET /relationships/:id`, `POST /relationships`, `POST /relationships/:id/{accept,decline,end}` |
| Assessments | `GET /assessments`, `POST /assessments`, `GET /assessments/:id`, `PUT /assessments/:id/answers/:itemId`, `POST /assessments/:id/submit`, `GET /relationships/:id/comparison` |
| Monthly cycle | `GET /relationships/:id/progress`, `POST /cycles/:id/start` |
| Growth plan | `GET /relationships/:id/plan`, `PUT /relationships/:id/plan/draft`, `POST /relationships/:id/plan/draft/confirm`, `DELETE /relationships/:id/plan/draft`, `PUT /practices/:id/days/:day`, `PUT /relationships/:id/reflection` |
| Meetings | `GET /relationships/:id/meetings`, `POST /relationships/:id/meetings`, `POST /meetings/:id/record`, `POST /meetings/:id/cancel` |
| Chat | `GET /chat/features`, `GET /people/directory?q=`, `GET /conversations`, `GET /conversations/unread`, `POST /conversations/direct`, `GET /conversations/:id`, `GET/POST /conversations/:id/messages` (`?before=` / `?after=` seq), `POST /conversations/:id/read`, `GET/PATCH/DELETE /messages/:id` |
| Spaces | `GET /spaces/can`, `GET /spaces/browse`, `POST /spaces`, `GET/PATCH /spaces/:id`, `POST /spaces/:id/{archive,restore,join}`, `POST /spaces/join-code`, `POST/PATCH/DELETE /spaces/:id/people[/:personId]`, `POST /spaces/:id/requests/:personId`, `GET/DELETE /spaces/:id/photo`, `POST /spaces/:id/channels`, `GET/PATCH/DELETE /channels/:id`, `POST /channels/:id/{join,people,topics}`, `PUT /conversations/:id/mine`, `POST /conversations/:id/leave`, `GET /people/:id/profile`, names (`GET /spaces/:id/names`, `POST /people/names`, `PUT /people/:id/names`) |
| Message actions | `PUT /messages/:id/reactions`, `POST /messages/:id/{pin,save,forward}`, `GET /conversations/:id/pins`, `GET /messages/saved`, `GET /messages/:id/{thread,details}`, `POST /conversations/:id/cards`, `GET /spaces/search` |
| New message | `POST /broadcast`, `GET/POST /scheduled`, `POST /scheduled/:id/send`, `DELETE /scheduled/:id` |
| Space meetings | `GET/POST /space-meetings`, `GET /space-meetings/:id`, `PUT /space-meetings/:id/{answer,agenda,reminders}`, `POST /space-meetings/:id/{agenda/share,nudge,cancel,check-in}`, `GET /space-meetings/:id/{dates,invitations,code}` |
| Check-ins | `GET /questions`, `POST /conversations/:id/questions`, `GET /questions/:id`, `PUT /questions/:id/answer`, `GET /questions/:id/results`, `POST /questions/:id/{nudge,close}` |
| Settings and presence | `GET/PATCH /me/chat-prefs`, `GET /presence` |
| Celebrations | `GET /celebrations`, `GET/PUT /celebrations/settings`, `POST /celebrations/greet` |
| Calendar | `GET /calendar?from=&to=` |
| Leader insight | `GET /insight` |
| Storage | `GET /admin/storage` |
| Paid access | `GET/PUT /admin/access`, `GET /admin/access/banks`, `POST /admin/access/payout/check`, `PUT /admin/access/payout`, `GET /admin/access/sales[.csv]`, `POST /admin/access/sales/:id/refunded`, `POST /admin/members/:id/waive-fee`, `GET /access/status`, `POST /access/{pay,verify}`, `GET /me/receipts` |
| Cells | `GET/POST /cells` (admins), `PATCH /cells/:id`, `POST /cells/:id/{archive,unarchive}`, `POST /cells/:id/members`, `PATCH/DELETE /cells/:id/members/:personId` |
| Files | `POST /conversations/:id/files` (upload ticket), `PUT /files/:id/content` (local storage only), `POST /files/:id/complete`, `GET /files/:id/download?inline=1`, `GET /conversations/:id/files`, `GET /files/recent` |
| Calls | `POST /conversations/:id/calls` (start or join), `GET /conversations/:id/call`, `POST /calls/:id/{join,mute,leave,decline,lock,admit}`, `GET /calls/:id/door`, `GET/POST /calls/:id/breakouts`, `POST /calls/:id/breakouts/{enter,move,close}` |
| Realtime | `GET /realtime` (WebSocket) |
| Push | `GET /push/config`, `POST/DELETE /push/subscriptions`, `POST /push/test` |
| Staff | `GET /staff/overview`, `GET /staff/churches?status=&q=`, `GET /staff/churches/:id`, `POST /staff/churches/:id/{status,plan}`, `GET /staff/people?q=` (`?staff=1` lists staff), `POST /staff/super-admins`, `GET /staff/audit` |

Request schemas and response types live in `packages/shared/src/domain.ts`, `plans.ts`, `api-types.ts`, `chat.ts` and `spaces.ts`.

## Web app

| Route | Screen |
|---|---|
| `/` | Welcome |
| `/signin`, `/profile`, `/start`, `/join`, `/join/invite`, `/register-church`, `/pending` | Sign-in and onboarding |
| `/home` | Member home ("Me" and "My disciples") |
| `/disciplers`, `/invite`, `/discipler-request` | Choose a discipler, invite someone, ask for discipler status |
| `/relationships/[id]` | Request, baseline, then the Results, Growth plan and Meetings tabs (`#plan`, `#meetings`) |
| `/assessments`, `/assessments/[id]` | Assessments hub and the question flow |
| `/account`, `/account/data`, `/account/two-factor` | Account settings; download your data or delete your account; two-factor sign-in |
| `/messages`, `/messages/[id]`, `/messages/[id]/thread/[messageId]` | Spaces: the list beside the open conversation or thread (phones show one at a time) |
| `/messages/spaces/[id]`, `/messages/channels/[id]`, `/messages/browse` | A space's home (with `/requests` for leaders), a channel's topics, and spaces to join |
| `/messages/meetings`, `/messages/check-ins`, `/messages/search`, `/messages/files`, `/messages/saved`, `/messages/drafts`, `/messages/archived` | Meetings, check-ins, search, files, saved messages, drafts and scheduled, archived |
| `/calendar` | The team calendar |
| `/celebrations` | Birthdays and anniversaries coming up |
| `/admin`, `/admin/approvals`, `/admin/members`, `/admin/members/[id]`, `/admin/cells`, `/admin/cells/[id]`, `/admin/invites`, `/admin/log`, `/admin/settings` | Church console |
| `/announcements` | Announcements from DaveUp |
| `/community`, `/community/ideas/[id]`, `/community/help/[id]` | DaveUp Community |
| `/staff`, `/staff/churches`, `/staff/churches/[id]`, `/staff/people`, `/staff/roles`, `/staff/announcements`, `/staff/community`, `/staff/activity` | DaveUp staff console |

Administrators land in the Church console after signing in. A "Member app" link takes them to the member side if they also disciple people.

Breakpoints follow the desktop design guide:

- 1024px and up: sidebar with labels
- 768–1023px: icon-only rail
- below 768px: phone layout with a bottom tab bar
- 1280px and up: a right-hand context column on some screens

## Homepage

The public homepage (`apps/web/app/page.tsx`) is the `DaveUpN.html` design (December 2026), ported as it is:

- **Markup:** `components/site/homeMarkup.ts`, with real links (sign up, sign in, register an organization, `/privacy`, `/terms`).
- **Styles:** `components/site/daveup-home.css`, scoped under `.dvh` with the design's animations renamed `dvh-*`. The end of the file holds what the live site adds: the header's light/dark button, the floating header on scroll, the phone menu and back-to-top.
- **Behaviour:** `components/site/HomeScripts.tsx` (the design's scripts: reveal on scroll, the interactive Home screen in the hero, the mixer, Academy and Library previews, the monthly/yearly switch), plus "Open DaveUp" for people already signed in.

Light or dark follows the site theme (`html[data-site-theme]`), otherwise the device. Edit the files above directly; the design file is not read at build time.

## Not built yet

Checked against the code in December 2026.

- **Before real users:** set `BREVO_API_KEY` and a verified `EMAIL_FROM`. SMS codes for phone sign-in still need a Termii account.
- **AI features:** plan drafts, meeting preparation and summaries, and the meeting recording pipeline.
- **Notifications:** email digests of unread messages.
- **Church console:** departments as structures in the console (today a department is a Space).
- **Other member features:** family circle, stories and Storehouse. (Journal sermon notes, Academy courses, the Bible reader and Support are built.)
- **DaveUp staff console:** disputes, billing operations beyond changing an organization's plan, sponsored items, music playlists, and a "view as another role" switch. Announcements can't target a country yet (organizations have no country field), and approvers aren't emailed when one is waiting.
- **Mobile app:** Expo.
- **Infrastructure:** monitoring, and backups of shared files (the database is [backed up](#backups)).

## Conventions

- **No sample data:** no seed scripts, demo churches or fake codes. Data enters only through real flows, and the tests use their own database.
- **Shared rules live in `@daveup/shared`:** the API and every client use the same question bank, scoring, schemas and types.
- **Not found and not yours look the same:** routes return 404 rather than 403 for someone else's records, so IDs can't be probed.
- **Additive migrations:** never edit an applied migration; add a new numbered file. The [automatic checks](#automatic-checks) refuse a change to an old one.
- **Wording from the PRD:** scores are framed as development indicators, never grades or rankings. Template suggestions are labelled "for review".

## Troubleshooting

**`npm run …` fails with `diagnostics.tracingChannel is not a function`.**
npm is picking up an old Node (19) from a `node_modules` folder in a parent directory, often `~/node_modules/node`. Remove that folder, or run the tools with your shell's Node directly:

```sh
node node_modules/tsx/dist/cli.mjs watch apps/api/src/index.ts              # API
(cd apps/web && node ../../node_modules/next/dist/bin/next dev -p 3000)    # web
(cd apps/api && NODE_ENV=test node ../../node_modules/vitest/vitest.mjs run) # API tests
```

**Port 5432 is already in use.**
That's expected: DaveUp's Postgres uses 5434.

**Docker commands hang.**
Docker Desktop may have stopped responding, for example after the disk filled up. Free some space and restart Docker Desktop, then run `npm run db:up` again.

**`daveup_test` or the `daveup_app` role is missing.**
The init script runs only when the Postgres volume is first created. Run `npm run db:down`, remove the `pgdata` volume (this deletes local data), then run `npm run db:up` and migrate again.
