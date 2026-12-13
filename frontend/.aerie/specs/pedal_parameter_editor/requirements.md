# Requirements — F41 `pedal_parameter_editor`

## Request (verbatim)

Feature description (F41 has no recorded request of its own; the parent request, F38's, is stored on F44
`pedal_catalog_create_page`):

> Part 1/4 of F38 pedal_catalog_create. Self-contained PedalParameterEditor in src/app/pedal-catalog/: add/remove
> rows (at least one), type knob or switch, label required and unique, key derived from label, knob integer range
> min<max (defaults 0/10). Outputs ParameterDefinition[] | null. Rules 7, 8 (knob/switch), 9, 10, 11, 17 of
> progress/pedal_catalog_create/split.md.

Decisions agreed with the human on 2026-10-20 (`scripts/harness.sh recall pedal parameter`, note #3): only three
parameter types exist (knob, switch, selector), matching the backend's
`../backend/src/pedals/pedal-parameters.ts`; keys are derived from the label and hidden from users; duplicate
labels are blocked; pedals are visual references only, nothing is exported or downloaded.

## Assumptions

- S1: the editor's output must pass the backend's `parseParameterDefinitions` unchanged: knob
  `{ key, label, type: 'knob', min, max }` with integer `min < max`, switch `{ key, label, type: 'switch' }`,
  non-blank trimmed `key`/`label`, unique keys (the request says "match its shape and validation exactly").
- S2: the selector type is not offered in F41; it is added by F42 as a new entry of the type registry (design §3)
  (the description says "type knob or switch").
- S3: key derivation is: trim, lowercase, decompose accents (NFD) and drop combining marks, replace every run of
  characters outside `a-z0-9` with one `_`, then strip leading/trailing `_` (the request says "lowercase, accents
  stripped, non-alphanumerics to `_`"; collapsing runs and stripping edges is an interpretation).
- S4: "duplicate label" means two rows whose derived keys are equal, so `Tone`, `tone ` and `Toné` are duplicates
  (the backend rejects duplicate keys, not duplicate labels). The error is shown on every row after the first one
  with that key.
- S5: a label whose derived key is empty (e.g. `!!!`, `日本`) is rejected with its own error instead of producing
  a blank key the backend would refuse.
- S6: a label is at most 255 Unicode code points after trimming, counted as `[...trimmed].length` (the F36
  pedal-label / Postgres `VARCHAR(255)` convention), and the editor holds at most 30 rows: "Add parameter" is
  disabled at 30 (decided by the human on 2026-10-20; the request is silent and the backend has no limit).
- S7: "at least one row" is enforced structurally: the editor starts with one blank knob row and the last row
  cannot be removed. The pure validator still returns `null` for an empty list.
- S8: min/max accept only base-10 integers within JavaScript's safe-integer range, negatives allowed
  (`-5`, `0`, `12`); blank, decimals, exponents (`1e3`) and a leading `+` are invalid.
- S9: changing a row's type keeps its label and keeps the knob's min/max drafts, so switching knob → switch →
  knob restores the earlier range.
- S10: `label_required` shows after the label field loses focus; every other error shows as soon as it occurs. A
  `revealErrors` input lets the F44 page show all errors on a submit attempt.
- S11: the component emits its current result once on creation and again only when the result changes
  (structural equality), not on every keystroke that leaves the result the same.
- S12: loading existing parameters into the editor (needed later by F46 edit) is out of scope.
- S13: the editor is not mounted anywhere in production; only its own spec renders it.

## R1 — Key derived from the label

The system SHALL derive each parameter's `key` from its label with `deriveParameterKey(label)` per S3.

| Case | Label | Expected key |
|---|---|---|
| a | `Level` | `level` |
| b | `Duration Time` | `duration_time` |
| c | `  Modé  ` | `mode` |
| d | `Nivel (dB)` | `nivel_db` |
| e | `Tone--Bass / Treble` | `tone_bass_treble` |
| f | `Ñandú 2` | `nandu_2` |
| g | `!!!` | `` (empty) |
| h | `日本` | `` (empty) |

## R2 — Valid parameter label

WHEN a row's label changes, the system SHALL validate it and, while any row's label is invalid, SHALL treat the
whole list as invalid.

| Case | Rows' labels | Expected |
|---|---|---|
| a | row 1 blank or only spaces | row 1 error `label_required` |
| b | row 1 `!!!` | row 1 error `label_unsupported` |
| c | `Tone`, `tone ` | row 2 error `label_duplicate`, row 1 no error |
| d | `Mode`, `Level`, `Modé` | row 3 error `label_duplicate`, rows 1-2 no error |
| e | `Level`, `Feedback` | no label errors |
| f | precedence on one row | `label_required` before `label_too_long` before `label_unsupported` before `label_duplicate` |
| g | row 1 of 256 code points after trim (`'a'.repeat(256)`) | row 1 error `label_too_long` |
| h | row 1 `'😀'.repeat(254) + 'a'` (255 code points, 509 UTF-16 units), or `'  ' + 'a'.repeat(255) + '  '` | no label error |
| i | `'a'.repeat(256)` twice | `label_too_long` on both rows, no `label_duplicate` |

## R3 — Valid knob range

WHEN a knob row's min or max changes, the system SHALL validate both as integers per S8 and require min < max.

| Case | min / max drafts | Expected |
|---|---|---|
| a | new knob row | drafts `0` / `10`, no error |
| b | `-5` / `5` | no error, output `min: -5, max: 5` |
| c | blank / `10` | error `min_invalid` |
| d | `0` / `2.5` | error `max_invalid` |
| e | `1e3` or `+5` as min | error `min_invalid` |
| f | `9007199254740992` as max | error `max_invalid` |
| g | `5` / `5` | error `range_invalid` |
| h | `8` / `3` | error `range_invalid` |
| i | `x` / `x` | `min_invalid` and `max_invalid`, no `range_invalid` |
| j | switch row with blank min/max drafts | no range error |

## R4 — Parameter list result

The system SHALL compute, with `buildParameterDefinitions(rows)`, either the list of definitions in row order or
`null`.

| Case | Rows | Expected |
|---|---|---|
| a | knob `Level` 0/10, switch `Bypass` | `[{ key:'level', label:'Level', type:'knob', min:0, max:10 }, { key:'bypass', label:'Bypass', type:'switch' }]` |
| b | knob label `  Feedback ` | `label: 'Feedback'`, `key: 'feedback'` |
| c | switch row whose min/max drafts are `3`/`1` | `{ key, label, type:'switch' }` with no `min`/`max` properties |
| d | any row with an R2 or R3 error | `null` |
| e | `[]` | `null` |
| f | every output of a–c | accepted by a verbatim copy of the backend's `parseParameterDefinitions` with `ok: true` and an equal `value` |
| g | no output object | contains a row id or any property other than those in case a |
| h | 31 otherwise valid rows | `null` (S6) |

## R5 — Add and remove rows

The system SHALL let the user add rows and remove rows while keeping at least one (the upper bound is R12).

| Case | Action | Expected |
|---|---|---|
| a | editor created | one knob row, blank label, min `0`, max `10` |
| b | "Add parameter" clicked | a knob row appended with blank label and `0`/`10`; focus on its label input |
| c | only one row | its Remove button is disabled |
| d | two or more rows | every Remove button is enabled |
| e | Remove clicked on row 2 of 3 | row 2 gone, rows 1 and 3 keep their values; focus on row 1's label input |
| f | Remove clicked on row 1 of 2 | focus on the new row 1's label input |

## R6 — Parameter type choice

The system SHALL offer, in each row's type control, exactly the types of the editor's type registry (`knob`,
`switch` in F41), and SHALL show the fields of the selected type only.

| Case | Condition | Expected |
|---|---|---|
| a | type control | options `knob`, `switch`, in that order, translated |
| b | knob selected | min and max inputs shown |
| c | switch selected | no min/max inputs in that row |
| d | knob 2/7 → switch → knob | min `2`, max `7` restored; label unchanged |

## R7 — Result emission

WHEN the editor is created and WHEN its result changes, the system SHALL emit `parametersChange` with the R4
result.

| Case | Action | Expected |
|---|---|---|
| a | editor created | exactly one emission: `null` |
| b | row 1 label typed `Level` | emission `[{ key:'level', label:'Level', type:'knob', min:0, max:10 }]` |
| c | then label cleared | emission `null` |
| d | then a second row added (still invalid) | no new emission (result still `null`) |
| e | label `Level` edited to `Level ` (trailing space) | no new emission (trimmed result unchanged) |
| f | valid list → type changed to switch | emission with the switch definition |

## R8 — Error display

The system SHALL show each row error under its field, linked to it for assistive technology.

| Case | Condition | Expected |
|---|---|---|
| a | blank label, field never blurred | no `label_required` message, `aria-invalid` absent |
| b | blank label, field blurred | `pedalParameters.errors.label_required`; input `aria-invalid="true"` and `aria-describedby` = the message id |
| c | `label_unsupported` / `label_duplicate` / `label_too_long` | message shown without blur |
| d | `min_invalid` / `max_invalid` / `range_invalid` | message under the range, without blur; the offending input(s) get `aria-invalid="true"` (both for `range_invalid`) |
| e | `revealErrors` input `true` | `label_required` shown on every blank row without blur |
| f | error fixed | its message and `aria-invalid` removed |

## R9 — Keys stay hidden

The system SHALL NOT show or let the user edit a parameter key.

| Case | Condition | Expected |
|---|---|---|
| a | row labelled `Duration Time` | no text node and no attribute value in the editor contains `duration_time` |
| b | editor controls | only label, type, min, max inputs and Add/Remove buttons |

## R10 — Local only

The system SHALL keep the editor free of network and file effects: it sends no HTTP request and offers no
export, download or copy action.

| Case | Flow | Expected |
|---|---|---|
| a | create, add 2 rows, edit, remove 1 | `HttpTestingController.verify()` passes with no requests |
| b | rendered DOM | no `a[download]`, no export/download/copy button |

## R11 — Translations

The system SHALL take every user-visible string of the editor from the `pedalParameters` namespace, with an
identical set of leaf keys in `public/i18n/es.json` and `public/i18n/en.json`, each a non-empty string.

| Case | Check | Expected |
|---|---|---|
| a | leaf paths under `pedalParameters` | `es` equals `en` |
| b | every leaf | non-empty string in both |
| c | every key listed in design.md "UI copy" | present |

## R12 — Row limit

WHILE the editor holds 30 rows, the system SHALL disable "Add parameter" and show the `limit_reached` hint; WHEN a
row is removed below 30, the system SHALL enable it again and hide the hint.

| Case | Condition | Expected |
|---|---|---|
| a | 29 rows | Add enabled, no `pedalParameters.limit_reached` text |
| b | 29 rows, Add clicked | 30 rows; Add `disabled`, `aria-describedby` = the hint id, hint `pedalParameters.limit_reached` shown |
| c | 30 rows, `addRow()` called directly | still 30 rows, no new emission |
| d | 30 rows, one removed | 29 rows; Add enabled; hint gone |

## P1 — F36 catalog code unchanged

`pedal-catalog.ts`, `pedal-catalog-api.service.ts`, `attach-draft.ts`, `song-pedal-errors.ts` and
`song-pedals-section` are not modified, `app.routes.ts` is not modified, and their existing specs
(`pedal-catalog-api.service.spec.ts`, `attach-draft.spec.ts`, `song-pedal-errors.spec.ts`,
`song-pedals-section.spec.ts`, `app.routes.spec.ts`, and the `songPedals` cases of `i18n-parity.spec.ts`) pass
unchanged.
