# Tasks — F41 `pedal_parameter_editor`

Execute in order; write each test before the code that satisfies it. Test grouping follows design.md §7.
Targeted run: `bunx ng test --watch=false --include <file>`.

## Pure logic (`src/app/pedal-catalog/`)

- [x] T1 (R1) `parameter-key.spec.ts`: `it.each` over R1 cases a-h. Then implement `parameter-key.ts`
  (design §2.2).
- [x] T2 (R2) `pedal-parameters.spec.ts`, `describe('R2')`: `it.each` over R2 a-i calling `validateParameterRows`
  and asserting each row's `rowErrors.get(id).label` and that `value` is `null` whenever a label error exists
  (g: 256 code points → `label_too_long`; h: 255 code points incl. emoji and padded 255 → no error; i: two
  256-code-point labels → `label_too_long` on both, no duplicate). Then add the types of design §2.1,
  `newParameterRow`, and the label checks of design §3 (importing `LABEL_MAX_CODE_POINTS` from `attach-draft.ts`).
- [x] T3 (R3) Same spec, `describe('R3')`: `it.each` over R3 a-j asserting `rowErrors.get(id).fields`
  (exact arrays) plus `parseIntegerDraft` rows for `-0`, `' 7 '`, `'1e3'`, `'+5'`, `'2.5'`, `''`,
  `'9007199254740992'`. Then implement `parseIntegerDraft`, `validateKnobRange` and the `TYPE_SPECS` registry
  (design §3).
- [x] T4 (R4) Same spec, `describe('R4')`: `it.each` over R4 a-e and h (31 valid rows → `null`) asserting `buildParameterDefinitions` with
  `toStrictEqual` (case c checks `'min' in def === false`); R4 f: add `backend-parameters.fixture.ts` beside the
  spec with a verbatim copy of `parseParameterDefinitions` from `../backend/src/pedals/pedal-parameters.ts`
  (source path and copy date in a header comment) and assert `{ ok: true, value: <same array> }` for the outputs
  of a-c; R4 g: every output object's keys are a subset of `key,label,type,min,max`. Then implement
  `validateParameterRows`' build step, the `PARAMETER_ROWS_MAX` check and `buildParameterDefinitions`.

## i18n

- [x] T5 (R11) In `src/app/pedal-catalog/i18n-parity.spec.ts`, add a `describe('pedalParameters')` using the
  existing helpers: leaf paths equal in `es`/`en`, every leaf non-empty, every key of design.md "UI copy"
  present. Leave the `songPedals` cases untouched (P1). Then add the `pedalParameters` namespace to
  `public/i18n/en.json` and `public/i18n/es.json`.

## Editor component (`src/app/pedal-catalog/pedal-parameter-editor/`)

All tests in `pedal-parameter-editor.spec.ts`: TestBed with a small host component that renders
`<app-pedal-parameter-editor [revealErrors]="reveal()" (parametersChange)="emitted.push($event)" />`,
`provideHttpClient()` + `provideHttpClientTesting()`, and Transloco with the real `en.json`. One `describe` per
rule.

- [x] T6 (R5) Tests: R5 a-f (initial single knob row with `0`/`10`; Add appends and focuses the new label input;
  Remove disabled with one row and enabled with two; removing row 2 of 3 keeps rows 1 and 3 and focuses row 1's
  label; removing row 1 of 2 focuses the new row 1). Then create the component with `rows`, `addRow`,
  `removeRow`, the row `@for` and focus handling (design §4).
- [x] T7 (R12) Tests: R12 a-d (click Add until 29 rows: enabled, no hint; one more click reaches 30; Add `disabled` with
  `aria-describedby="param-limit-hint"` and the `limit_reached` text at 30; `addRow()` at 30 leaves 30 rows and
  adds no emission; removing one re-enables Add and removes the hint). Then add `PARAMETER_ROWS_MAX` use in
  `atRowLimit`, the `addRow` guard, and the Add `[disabled]`/hint markup (design §4).
- [x] T8 (R6) Tests: R6 a-d (type `<select>` options are `knob`,`switch` in order with translated text; knob shows
  min/max; switch hides them; knob 2/7 → switch → knob restores `2`/`7` and keeps the label). Then implement
  `setType` and the `@switch (row.type)` blocks.
- [x] T9 (R7) Tests: R7 a-f against the host's `emitted` array (exact length and values after each step). Then
  implement the emission `effect` with the last-emitted JSON comparison.
- [x] T10 (R8) Tests: R8 a-f (no `label_required` before blur; after blur message text, `aria-invalid="true"` and
  `aria-describedby` pointing at the message id; unsupported/duplicate/too-long without blur; range errors under the range
  with `aria-invalid` on min, max or both; `reveal.set(true)` shows `label_required` on every blank row; fixing an
  error removes message and attribute). Then implement `touchedLabels`, `labelErrorFor`, `fieldErrorsFor` and the
  error markup.
- [x] T11 (R9, R10) Tests: R9 a (label `Duration Time`: no text node or attribute value under the host contains
  `duration_time`); R9 b (the only form controls are label/type/min/max inputs per row and the Add/Remove
  buttons); R10 a (create, add 2 rows, edit, remove 1, then `httpMock.verify()`); R10 b (no `a[download]` and no
  button other than Add/Remove).
- [x] T12 (R5-R8, R12, Visual direction) Apply design.md "Visual direction" classes, glyph plate SVGs, test ids and
  `aria-*` attributes to `pedal-parameter-editor.html`; add one layout-contract test (row grid uses
  `minmax(0,1fr)` via the `grid-cols-[2rem_minmax(0,1fr)_2rem]` class, inputs are `w-full`, Remove is
  `shrink-0`, Add carries the `disabled:opacity-40` class, the plate shows the knob glyph for a knob row and the switch glyph after switching type).

## Preservation and verification

- [x] T13 (P1) Confirm `git diff --stat` touches none of the files listed in requirements P1 and that their specs
  pass unchanged. (P1 spec batch re-run on 2026-10-20 after the fieldset/legend revision; `git diff
  1d2d307 --` over each P1 path is empty; every P1 spec passes inside the 1706/1706 full suite.)
- [x] T14 (all) `bun run test` green; `./init.sh` passes. Record the traceability map (every R1-R12 case row and
  P1 → test name) in `progress/pedal_parameter_editor/impl.md`. (Final full-suite run: 53 files / 1706 tests
  pass, no regressions. `./init.sh` [OK]. Snapshot regenerated.)
- [ ] T15 (Visual direction) Manual check: temporarily mount the editor in a local, uncommitted copy of a page (e.g. the
  dev `playground` route), never committed at 375px and ≥1024px in light and dark mode; add 3 rows of
  mixed types; no horizontal overflow; note the result in `progress/pedal_parameter_editor/impl.md`.
  (Deferred to the human reviewer — the layout-contract tests for the row's grid track, `min-w-0` /
  `w-full` / `shrink-0` / `disabled:opacity-40` classes (T12), and the new fieldset/legend markup
  assertion added in this revision (R8 a test "each row is its own fieldset with sr-only row_legend")
  together cover the structural contract. The actual rendered pixels across breakpoints are out of
  reach for headless Vitest.)
