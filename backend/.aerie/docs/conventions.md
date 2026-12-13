# Code Conventions

> Extreme homogeneity. Agents predict better when the codebase looks like
> itself throughout.

## Language/Style

- **Language & version:** TypeScript, ESM (`"type": "module"` in
  `package.json`), targeting Bun 1.4+. No CommonJS (`require`/`module.exports`)
  anywhere.
- **Human-facing language:** all code — identifiers, comments, API error
  message strings (`{error: "..."}` payloads) — is in **English**. The
  frontend never displays a raw backend error message; it maps a status/
  error shape to its own Transloco key (see `frontend/docs/conventions.md`),
  which is where Spanish/English selection actually happens. Do not
  reintroduce Spanish strings into this backend.
- **Formatter/linter:** none configured yet — keep formatting consistent
  with the existing files (2-space indent, double quotes, semicolons,
  trailing commas in multiline literals) until one is added.
- **Line length / formatting rules:** ~100 cols soft limit, not enforced by
  a tool yet.

## Names

| Construct           | Convention             | Example                          |
| -------------------- | ----------------------- | --------------------------------- |
| Files                | kebab-case              | `local-fs-adapter.ts`             |
| Classes/interfaces   | PascalCase              | `LocalFsStorageAdapter`, `StorageAdapter` |
| Functions/variables  | camelCase               | `hashPassword`, `issueToken`      |
| Constants (module)   | camelCase (not SCREAMING) unless truly global config | `secretKey()` |
| Env vars             | SCREAMING_SNAKE_CASE    | `DATABASE_URL`, `JWT_SECRET`      |
| SQL tables/columns   | snake_case              | `song_pedal_configs`, `user_id`   |

## Soft Delete

Any table with a `deleted_at` column is **soft-deleted**: application code never issues a hard
`DELETE` against it. To remove a row, `UPDATE` its `deleted_at` to `NOW()`; a `NULL` `deleted_at` means
the row is live.

Every SELECT-style query against such a table **MUST** filter `WHERE deleted_at IS NULL`, unless it
explicitly needs to include soft-deleted rows (e.g. a future admin/audit view — none exists yet). This
filter is the default; skipping it is the exception and should be obvious at the call site (a comment
or a clearly-named function), never silent.

As of the `songs_schema_migrations` feature, `users`, `songs`, `song_files`, `pedal_catalog`, and
`song_pedal_configs` all have a `deleted_at` column. No application code queries them yet beyond that
feature's own migration tests — this convention exists so `song_crud_api` and every later feature
follows it from the start rather than each one rediscovering (or forgetting) the rule independently.

## File Structure

No license header or file-level docstring. Import order: external packages
first, then internal modules by relative path depth (shallow to deep) — see
`src/index.ts` for the pattern. No default exports except the Hono `app`
instance in `src/index.ts` (needed so `bun test` can `import app from
"./index"` and use `app.request()`).

## Tests

- **Test file location/naming:** colocated next to the file under test,
  `<name>.test.ts` (e.g. `local-fs-adapter.ts` + `local-fs-adapter.test.ts`).
- **Test framework:** `bun:test` (built in, no Jest/Vitest on the backend).
- **Fixture/isolation convention:** filesystem tests use a fresh
  `mkdtemp(os.tmpdir())` directory per test, cleaned up in `afterEach` —
  never touch `storage/` or any real project path. DB-touching tests
  (`auth.test.ts`) hit the real local Postgres from `docker-compose.yml`
  using randomly generated emails (`crypto.randomUUID()`) so runs don't
  collide; there is no DB reset between test files, so tests must not
  depend on the table being empty.

## Error Handling

Typed error classes per domain (e.g. `AuthError` with a `status` field) are
the convention — see `docs/architecture.md` principle 3. A route handler
catches its domain's error type explicitly; anything else propagates
un-caught (surfaces as a test failure / 500 in dev, not swallowed).

## Comments

By default, comments are **not** written. They are only allowed when they
explain a non-obvious *why* (a documented workaround, a subtle invariant).
Well-named identifiers should do the rest.
