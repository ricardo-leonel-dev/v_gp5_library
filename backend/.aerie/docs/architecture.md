# Architecture — What does "doing a good job" mean here?

> This document defines the quality bar for this project. The reviewer agent
> evaluates code against this file. If it's not here, it's not a requirement.

## Principles

1. **Layers.**
   - `src/db/` — persistence: the `Bun.sql` client (`client.ts`) and plain
     `.sql` migration files (`migrations/`), applied via `bun run migrate`.
     No ORM.
   - `src/storage/` — physical file storage (preset dumps, IR/NAM files,
     cover images, pedal reference photos) behind the `StorageAdapter`
     interface. `LocalFsStorageAdapter` is the only implementation today;
     a future `SupabaseStorageAdapter` swaps in without touching callers.
   - `src/auth/` — password hashing (`password.ts`, native `Bun.password`),
     JWT issuance/verification (`jwt.ts`, via `jose`), and the
     register/login/getMe business logic (`user-service.ts`).
   - `src/middleware/` — Hono middleware: `require-auth.ts` (JWT), and
     `require-admin.ts` (admin role, read from the DB on every request,
     mounted on `/admin/*` only), plus CORS and the unknown-route guard.
   - `src/admin/` — operator CLI scripts, never imported by `src/index.ts`:
     `set-role.ts` (`bun run set-role <email> <user|admin>`), the only code
     that writes `users.role`.
   - `src/index.ts` — the Hono app: route wiring only, no business logic
     inline beyond simple request validation.
   - Every future domain area (songs, song files, pedal catalog) follows the
     same shape: a `*-service.ts` with the business logic + DB queries,
     routes wired in `index.ts` calling into it. Don't introduce a
     controller/service/repository split beyond this — it isn't needed at
     this size.
2. **Dependencies.** Prefer what Bun ships natively (`Bun.sql`,
   `Bun.password`, `Bun.file`/`Bun.write`) over adding an npm package. Add a
   real dependency only when there's no native equivalent — `hono` (HTTP
   framework) and `jose` (ESM-native JWT) are the only two right now, both
   deliberate exceptions. Never add an ORM, a validation library, or a
   testing framework beyond `bun:test` without discussing it first — the
   surface here doesn't justify one yet.
3. **Error handling.** Domain errors are typed exceptions (see `AuthError`
   in `auth/user-service.ts`) carrying an HTTP status; route handlers catch
   the specific error type and map it to a JSON `{error: message}` response
   with that status. Never let an unexpected exception surface as a raw
   500 with a stack trace to the client — but also never swallow one
   silently; let genuinely unexpected errors propagate so they show up in
   logs/tests instead of being caught-and-ignored.
4. **State/mutability.** No shared mutable state between requests beyond
   the singleton DB connection (`getDb()`) and the storage adapter — both
   are I/O handles, not app state. Every request handler must be safe to
   run concurrently with any other.
5. **Multi-tenancy is enforced in the service layer, never trusted from the
   client.** Every query touching `songs`, `song_files`, or
   `song_pedal_configs` filters by `userId` taken from the verified JWT
   (`c.get("userId")`), never from a request body/param. A service function
   that takes a `songId` without also taking (and checking) a `userId` is a
   bug.

## Data Flow

```
HTTP request
  -> Hono route (src/index.ts)
  -> cors middleware (all paths, answers OPTIONS preflight from allow-list)
  -> unknown-route guard (404 JSON if the path exists under no method)
  -> requireAuth middleware (verifies JWT, loads the live user's role (401 if none), attaches userId and role) [skipped for /health, /auth/*]
  -> requireAdmin middleware (403 unless context.role = 'admin'; role was loaded by requireAuth from the DB this request) [/admin/* only]
  -> *-service.ts (business logic, DB queries via Bun.sql, files via StorageAdapter)
  -> JSON response
```

A known path with no handler for the request method (e.g. `PUT /songs`, where only
`GET`/`POST /songs` are registered) reaches `requireAuth` exactly as before — `401`
without a valid token — and only lands in the JSON `notFound` handler after auth
passes.

The GP-5 pedal connection itself never touches the backend — it's entirely
in the frontend over Web MIDI (see `frontend/docs/architecture.md`). The
backend only ever sees already-read preset bytes (on upload) or serves them
back out (on export/import).

## Deployment Stages & Provider Configuration

Every external dependency this backend has — the Postgres connection and the
storage adapter — is resolved per a single active *deployment stage* selected
at startup from the `APP_STAGE` environment variable. There are exactly three
known stages, all declared in a git-tracked config file.

### `src/config/stages.json` schema

```
src/config/stages.json         ← R1 (feature 10)
```

| Field            | Purpose                                                       |
| ---------------- | ------------------------------------------------------------- |
| `db.provider`    | Always `"postgres"` today; kept for self-documentation.       |
| `db.connectionEnv` | Name of the env var that holds the Postgres connection string (`DATABASE_URL` for every stage). |
| `db.defaultUrl`  | Fallback connection string when the env var is unset. **Only set for `dev`.** |
| `storage.provider` | Storage backend discriminator: `"local-fs"` today; a future value (e.g. `"supabase-storage"`) extends the switch in `createStorageAdapter`. |
| `storage.dirEnv` | Name of the env var that holds the storage root directory (`STORAGE_DIR` for every stage). |
| `storage.defaultDir` | Fallback directory when the env var is unset. **Set for every stage.** |
| `cors.allowedOriginsEnv` | Name of the env var that holds the comma-separated allowed origins (`CORS_ALLOWED_ORIGINS` for every stage). |
| `cors.defaultOrigins` | Fallback allowed origins when the env var is unset. **Only set for `dev`** (`["http://localhost:4200"]`); `staging`/`main` deliberately omit it so a misconfigured deploy fails at startup. |

The full `src/config/stages.json` (per-feature spec, verbatim):

```json
{
  "dev": {
    "db": {
      "provider": "postgres",
      "connectionEnv": "DATABASE_URL",
      "defaultUrl": "postgres://postgres:postgres@localhost:5432/gp5_library"
    },
    "storage": { "provider": "local-fs", "dirEnv": "STORAGE_DIR", "defaultDir": "./storage" },
    "cors": {
      "allowedOriginsEnv": "CORS_ALLOWED_ORIGINS",
      "defaultOrigins": ["http://localhost:4200"]
    }
  },
  "staging": {
    "db": { "provider": "postgres", "connectionEnv": "DATABASE_URL" },
    "storage": { "provider": "local-fs", "dirEnv": "STORAGE_DIR", "defaultDir": "./storage" },
    "cors": { "allowedOriginsEnv": "CORS_ALLOWED_ORIGINS" }
  },
  "main": {
    "db": { "provider": "postgres", "connectionEnv": "DATABASE_URL" },
    "storage": { "provider": "local-fs", "dirEnv": "STORAGE_DIR", "defaultDir": "./storage" },
    "cors": { "allowedOriginsEnv": "CORS_ALLOWED_ORIGINS" }
  }
}
```

`dev.db.defaultUrl` mirrors `.env.example`'s `DATABASE_URL` exactly so a fresh
checkout with no `.env` at all still resolves a usable local-Postgres
connection string. `staging`/`main` deliberately omit `defaultUrl`: a missing
connection string in a real deploy environment must fail loudly at `getDb()`'s
first call, never silently fall through to a value that would point
staging/prod at someone's laptop.

### `APP_STAGE` selection

`getActiveStage(env)` (in `src/config/stage.ts`) resolves the active stage
on every call to `getDb()` / `getStorage()`:

| `APP_STAGE` value        | Resolved stage |
| ------------------------ | -------------- |
| unset                    | `dev` (R3)     |
| empty string             | `dev` (R3)     |
| `"dev"` / `"staging"` / `"main"` | that stage (R2) |
| any other value          | `StageConfigError` (R4) |

`StageConfigError` is **not** a `SongError`/`AuthError`-style typed HTTP error:
those exist to map an in-flight request to a JSON response. `StageConfigError`
is a startup-time failure meant to crash the process before it ever accepts a
request — an invalid `APP_STAGE` is misconfiguration, not a per-request
condition.

### Per-stage resolution rules

| Stage    | DB connection (`getDb()`)                                          | Storage adapter (`getStorage()`)                                | CORS allow-list (`resolveAllowedOrigins()`)                      |
| -------- | ------------------------------------------------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------- |
| `dev`    | env var if set, else `dev.db.defaultUrl` (R5, R6)                 | env var if set, else `dev.storage.defaultDir` (R10)             | env var if set, else `dev.cors.defaultOrigins`                  |
| `staging`| **env var required** — throws `StageConfigError` if unset (R7)     | env var if set, else `staging.storage.defaultDir` (R10)         | **env var required** — throws `StageConfigError` if unset       |
| `main`   | **env var required** — throws `StageConfigError` if unset (R7)     | env var if set, else `main.storage.defaultDir` (R10)           | **env var required** — throws `StageConfigError` if unset       |

The DB rule differs by stage deliberately (a real Postgres connection string
is a credential; pointing staging/prod at a developer-laptop fallback is a
real risk). The storage rule is uniform: a directory path is not a
credential, so `defaultDir` is safe to leave as a fallback for every stage.
The CORS rule follows the DB rule: an allowed origin list pins which
browsers can call this API, so `staging`/`main` deliberately require the
operator to set it explicitly. A wildcard `"*"` is rejected at startup in
every stage (R5 of feature 11).

`src/db/client.ts`'s `getDb()` builds its `Bun.sql` client from
`resolveDatabaseUrl()`. `src/storage/index.ts`'s `getStorage()` builds its
`StorageAdapter` from `createStorageAdapter()`. **Both are still
zero-argument functions returning the same types as before this feature** —
no caller in `src/auth/`, `src/songs/`, `src/pedals/`,
`song-pedal-configs/`, or `src/index.ts` requires a code change.

### Pointing `staging`/`main` at hosted Supabase Postgres (R15)

The same wire-compatible Postgres protocol that powers local development
also powers hosted Supabase Postgres — `Bun.sql` / `bun run migrate` need
no special-casing. To point a deploy environment at Supabase:

1. In the Supabase project dashboard, open **Project Settings → Database →
   Connection string**.
2. Pick **URI** and the **Session pooler** or **Transaction pooler** per
   Supabase's own guidance for serverless/short-lived connections vs.
   long-lived ones.
3. Set that string as the deploy environment's `DATABASE_URL`.
4. Run `bun run migrate` once against it before first use. `bun run
   migrate` already goes through `getDb()` → `resolveDatabaseUrl()`, so no
   other code change is needed.

### Pointing `staging`/`main` at another Docker-hosted Postgres instance

Identical mechanism — start the container, set that deploy environment's
`DATABASE_URL` to its connection string, run `bun run migrate` once. (No
`docker-compose.yml` exists in this repo yet for staging/prod — out of
scope for this feature; this only builds the resolution mechanism, not any
particular staging deployment's infrastructure.)

### Storage-provider extensibility

Every stage resolves to `LocalFsStorageAdapter` as of this feature. No
`SupabaseStorageAdapter` or other cloud adapter is implemented here. A
future feature adds a new `case` to `createStorageAdapter`'s `switch` (in
`src/config/stage.ts`) and a new `storage.provider` value per stage,
without touching `StorageAdapter`, `getStorage()`, or any caller.

### Auth decision (R16)

Keep the existing JWT-based auth approach (`src/auth/jwt.ts` +
`require-auth.ts`); do **not** migrate to Supabase Auth as part of this
feature. Using Supabase *Postgres* for a stage does **not** require using
Supabase *Auth* for that same stage — they are independently selectable
products; nothing about this feature's DB-provider resolution mechanism
forces an auth-scheme change.

This is a "for now" decision, not a permanent rejection: migrating to
Supabase Auth remains an option to opt into later as its own future
feature, once desired, rather than something this feature forecloses.

## Admin role and plan changes

`users.role` is `'user'` (default) or `'admin'` (migration 0006, CHECK
`users_role_valid`). The role is **never** put in the JWT: `requireAuth`
runs `SELECT role FROM users WHERE deleted_at IS NULL` on every protected
request and stores the result in context, so granting or revoking admin —
or a soft-delete — takes effect on the next request with the same token.
`requireAdmin` then reads `c.get("role")` from that context lookup (no
second DB call). A soft-deleted or missing caller is rejected by
`requireAuth` (401), not by `requireAdmin` (403). No HTTP endpoint
creates, grants or revokes roles.

`setUserPlan(userId, plan, changedBy)` in `src/plans/plan-service.ts` is the
only code that writes `users.plan`. It validates `plan` against
`PLAN_LIMITS`' keys, then in one transaction locks the user row
(`SELECT ... FOR UPDATE`), updates the plan and inserts a `plan_changes`
audit row (`changed_by` = admin id, or `NULL` for a non-human actor such as
billing). A same-plan call is a no-op with no audit row. `plan_changes` is
append-only, so it has no `updated_at`/`deleted_at` — a documented exception
to the soft-delete convention. Admin routes: `PATCH /admin/users/:id/plan`
and `GET /admin/users?email=<email>` (case-insensitive after trim, live users only).

### Bootstrapping an admin

1. The person registers normally (`POST /auth/register`).
2. With the target stage's env set (`APP_STAGE`, `DATABASE_URL`), run
   `bun run set-role <email> admin`. Revoke with
   `bun run set-role <email> user`. Both take effect on the user's next
   request; no re-login. The script exits 1 (and changes nothing) for an
   unknown/soft-deleted email or bad arguments.
3. Fallback when only a SQL console is available (e.g. Supabase dashboard):
   ```sql
   UPDATE users SET role = 'admin', updated_at = NOW()
   WHERE lower(email) = lower(btrim('<email>')) AND deleted_at IS NULL
   RETURNING id, email, role;
   ```
   Confirm exactly one row is returned.

## Email normalization

`users.email` is stored trimmed and lowercase. `normalizeEmail` (trim +
`toLowerCase()`, `src/auth/email.ts`) is the only normalizer; `register`,
`login`, the admin email lookup and `set-role` all use it and match with
`lower(email) = <normalized input>`. The unique index `users_email_lower_key`
on `lower(email)` covers every row, soft-deleted included, so a soft-deleted
account still owns its email (migration 0007 dropped `users_email_key`). A
concurrent duplicate register maps `23505` to 409. JWTs carry the user id,
never the email, so they are unaffected.

If migration `0007` aborts with `case-insensitive email collision`, follow the
recovery runbook in the header comment of
`src/db/migrations/0007_email_lowercase.sql` (its source of truth).

## What NOT to do

- Don't add an ORM "for convenience" — `Bun.sql` tagged templates are
  already parameterized/safe and the schema is small.
- Don't store file bytes in Postgres (no `bytea` blobs) — they belong in
  `StorageAdapter`; Postgres only holds the `storage_key` reference.
- Don't accept a `userId` from the request body/query string for any
  authenticated route — it always comes from the verified JWT.
- Don't add a session/cookie mechanism alongside the JWT Bearer auth — pick
  one (JWT) and keep it consistent everywhere (mirrors the user's own
  `rollcall` project).

## Open question deferred from `0001_init.sql` — multiplicity of `ir`/`nam` rows

`0001_init.sql` flagged that a song's signal chain can reference several
`ir` and `nam` `song_files` rows (the GP-5 hardware exposes 20 user IR
slots and 80 SnapTone/NAM captures), but did not pin down whether the
database itself should enforce a per-song cap on those rows. We
deliberately do **not** enforce a database-level cap on the number of
`ir`/`nam` `song_files` rows per song.

The pedal's 20 IR / 80 NAM slot counts are a property of what's loaded
on the physical device at one time — a property of the device, not of
the user's saved library. A user's saved bundle for a song may
reference more IR/NAM variations than currently fit on the pedal, since
the user picks which ones to swap in and upload at any given moment.
Conflating "device slot capacity" with "rows we store about a song"
would block a legitimate use case, and Postgres `CHECK` constraints
can't reference other rows anyway — a trigger would be the only way to
do it, for a limit that's the wrong shape to enforce at the storage
layer.

If a real per-song or per-plan cap ever becomes a product requirement,
it belongs to `plan_limits_enforcement` (feature 9), not as a hardcoded
schema constraint here.
