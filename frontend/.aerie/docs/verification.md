# Verification — How to prove a feature works

> Golden rule: the agent doesn't say "it works," it proves it. Every feature
> ends with executable evidence, not just claims.

## Verification Levels

### Level 1 — Unit Tests (mandatory)

```bash
bun run test
```

This matches `.harness.json`'s `verify_command` — `init.sh` runs it before
allowing a session to close. Runs under Vitest via `@angular/build:unit-test`.

### Level 2 — Integration Test

```bash
bun run build   # catches template/compile errors unit tests miss
bun run start   # http://localhost:4200
```

For anything touching the pedal connection, manually verify in an actual
Web-MIDI-supporting browser (Chrome, Edge, or Firefox 108+) with the GP-5
connected over USB — this can't be automated in CI without real hardware.
For anything touching auth, run the backend locally
(`cd ../backend && bun run dev`) and exercise the real login/register flow
against it, not a mock.

### Level 3 — Manual Smoke Test (optional but recommended)

Toggle dark mode and the language switcher manually and confirm both
persist across a page reload (`localStorage` keys `gp5_dark_mode` and
Transloco's active lang). In Safari, confirm the app still loads and
`PedalConnection.isSupported()` correctly reports `false` rather than
throwing.

## Anti-patterns (do not do)

- "I added the feature, it should work." → missing executable proof.
- A test that only checks "it didn't throw" → check the actual result.
- Testing `WebMidiPedalConnection` against a real MIDI device in CI —
  stub `navigator.requestMIDIAccess` instead; only manual Level 3 testing
  uses real hardware.
- Marking a feature `done` without `init.sh` passing.

## Final Check Before Closing

```bash
./init.sh   # must end with [OK] Environment ready
```

If `init.sh` is red, do not close the session as `done` — record the blocker
and set the feature's status to `blocked` instead.
