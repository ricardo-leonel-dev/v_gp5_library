# Verification — How to prove a feature works

> Golden rule: the agent doesn't say "it works," it proves it. Every feature
> ends with executable evidence, not just claims.

## Verification Levels

### Level 1 — Unit Tests (mandatory)

```bash
bun test
```

This matches `.harness.json`'s `verify_command` — `init.sh` runs it before
allowing a session to close. Requires local Postgres up
(`docker compose up -d` from the repo root) and `backend/.env` present
(`cp .env.example .env`), since the auth/DB tests hit a real database.

### Level 2 — Integration Test

Start the real server and hit it over HTTP:

```bash
bun run dev
curl -s http://localhost:3000/health
curl -s -X POST http://localhost:3000/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"a-real-password"}'
# copy the returned token, then:
curl -s http://localhost:3000/auth/me -H "Authorization: Bearer <token>"
```

For a feature touching file storage, additionally confirm the bytes landed
under `storage/` (or wherever `STORAGE_DIR` points) and round-trip
byte-identical via the `StorageAdapter` put/get test pattern already used
in `src/storage/local-fs-adapter.test.ts`.

### Level 3 — Manual Smoke Test (optional but recommended)

Run the migration against a fresh local Postgres
(`docker compose down -v && docker compose up -d && bun run migrate`) and
confirm no errors — catches migration ordering/idempotency issues that unit
tests won't.

## Anti-patterns (do not do)

- "I added the feature, it should work." → missing executable proof.
- A test that only checks "it didn't throw" → check the actual result.
- Mocking `Bun.sql` or the `StorageAdapter` instead of exercising them for
  real (local Postgres and a temp dir are cheap — use them).
- Marking a feature `done` without `init.sh` passing.

## Final Check Before Closing

```bash
./init.sh   # must end with [OK] Environment ready
```

If `init.sh` is red, do not close the session as `done` — record the blocker
and set the feature's status to `blocked` instead.
