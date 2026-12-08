# Design — F41 `pedal_parameter_editor`

Conventions (standalone components, signals for state, Transloco, colocated Vitest specs, `data-testid`s) come
from `docs/architecture.md` and `docs/conventions.md`; F36 (`specs/pedal_catalog_attach/design.md`) set the
`src/app/pedal-catalog/` folder, its pure-helper-plus-component split and its visual language. This file only
records choices made within them.

## 1. Starting point

- Backend contract: `../backend/src/pedals/pedal-parameters.ts`. `parseParameterDefinitions` accepts an array of
  `{ key, label, type, ... }`, trims `key` and `label`, rejects blank ones, rejects duplicate keys, accepts only
  `knob | switch | selector`; a knob's `min`/`max` default to `0`/`10` when absent, must be integers
  (`Number.isInteger`) and `min < max`. The client always sends both `min` and `max` and already-trimmed values,
  so the backend's defaults and trimming never change what the user saw.
- Nothing calls the backend in F41 (R10). F44 sends the emitted array; F45 reads stored definitions.
- The editor is a leaf component with no route; F44 mounts it.

## 2. Types and key derivation

### 2.1 `src/app/pedal-catalog/pedal-parameters.ts` (types, registry, validator)

The definition union mirrors the backend **verbatim, including `selector`**, because F44/F45 read and send the
backend shape and F42 must not have to change the type:

```ts
export type ParameterDefinition =
  | { key: string; label: string; type: 'knob'; min: number; max: number }
  | { key: string; label: string; type: 'switch' }
  | { key: string; label: string; type: 'selector'; options: string[] };

export type ParameterType = ParameterDefinition['type'];

/** Types the editor offers. F42 adds 'selector'. */
export type EditorParameterType = Extract<ParameterType, 'knob' | 'switch'>;

export interface ParameterRowDraft {
  id: number;                 // local, for @for tracking and focus; never emitted (R4 g)
  type: EditorParameterType;
  label: string;              // raw input
  min: string;                // raw input; kept while the row is a switch (S9)
  max: string;
}

export type LabelError = 'label_required' | 'label_too_long' | 'label_unsupported' | 'label_duplicate';
export type RangeFieldError = 'min_invalid' | 'max_invalid' | 'range_invalid';

export interface RowErrors {
  label: LabelError | null;
  fields: RangeFieldError[];  // type-specific errors; F42 widens the union with its option errors
}

export interface ParameterValidation {
  value: ParameterDefinition[] | null;   // null iff rows is empty, over 30, or any row has an error (R4 d, e, h)
  rowErrors: ReadonlyMap<number, RowErrors>;
}

export const KNOB_DEFAULT_MIN = 0;
export const KNOB_DEFAULT_MAX = 10;
export const PARAMETER_ROWS_MAX = 30;                                    // S6, R12
// label limit: LABEL_MAX_CODE_POINTS (255), imported read-only from './attach-draft' (S6; file not modified, P1)

export function newParameterRow(id: number): ParameterRowDraft;          // knob, '', '0', '10' (R5 a, b)
export function parseIntegerDraft(raw: string): number | null;           // S8
export function validateParameterRows(rows: readonly ParameterRowDraft[]): ParameterValidation;
  // value is also null when rows.length > PARAMETER_ROWS_MAX (R4 h)
export function buildParameterDefinitions(rows: readonly ParameterRowDraft[]): ParameterDefinition[] | null;
  // = validateParameterRows(rows).value
```

`parseIntegerDraft`: `raw.trim()` must match `/^-?\d+$/` and `Number(raw)` must satisfy `Number.isSafeInteger`;
otherwise `null`. `-0` maps to `0`.

### 2.2 `src/app/pedal-catalog/parameter-key.ts` (R1)

```ts
export function deriveParameterKey(label: string): string;
// label.trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
//      .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
```

Separate file because F45 (song config values) may need to match stored keys and it has no dependency on the
editor.

## 3. Type registry (extension point for F42)

Inside `pedal-parameters.ts`:

```ts
interface ParameterTypeSpec<T extends EditorParameterType> {
  type: T;
  validateFields(row: ParameterRowDraft): RangeFieldError[];
  build(key: string, label: string, row: ParameterRowDraft): Extract<ParameterDefinition, { type: T }>;
}

export const EDITOR_PARAMETER_TYPES: readonly EditorParameterType[] = ['knob', 'switch'];   // R6 a order
const TYPE_SPECS: { [T in EditorParameterType]: ParameterTypeSpec<T> } = {
  knob:   { type: 'knob',   validateFields: validateKnobRange, build: (key, label, r) => ({ key, label, type: 'knob', min: parseIntegerDraft(r.min)!, max: parseIntegerDraft(r.max)! }) },
  switch: { type: 'switch', validateFields: () => [],          build: (key, label) => ({ key, label, type: 'switch' }) },
};
```

`validateParameterRows` is type-agnostic: label checks (R2), then `TYPE_SPECS[row.type].validateFields(row)`,
then `build` for every row only when no row has errors. The mapped type makes the registry exhaustive, so adding
`'selector'` to `EditorParameterType` fails to compile until F42 adds its spec.

What F42 changes, all additive: `EditorParameterType` gains `'selector'`; `ParameterRowDraft` gains
`options: string[]`; `RowErrors.fields` gains the option error union; `TYPE_SPECS` and `EDITOR_PARAMETER_TYPES`
gain one entry; the template gains one `@case ('selector')` block; i18n gains `types.selector` and its errors.
No existing line of the knob/switch logic is rewritten.

### Label validation (R2)

Per row: `trimmed = label.trim()`; blank → `label_required`; else `[...trimmed].length > LABEL_MAX_CODE_POINTS`
→ `label_too_long`; else `deriveParameterKey(trimmed) === ''` → `label_unsupported`; else if an earlier row
(lower index) has the same non-empty key → `label_duplicate`. Rows with `label_required`/`label_too_long`/
`label_unsupported` do not take part in duplicate detection (R2 i). Code points, not `.length`, because Postgres
`VARCHAR(255)` counts characters (same rule as F36's `validateAttachDraft`).

### Knob range (R3)

`min = parseIntegerDraft(row.min)`, `max = parseIntegerDraft(row.max)`; push `min_invalid`/`max_invalid` for each
`null`; only when both parse, `min >= max` → `range_invalid`.

## 4. Component — `src/app/pedal-catalog/pedal-parameter-editor/pedal-parameter-editor.{ts,html}`

Selector `app-pedal-parameter-editor`, standalone, imports `TranslocoDirective`.

| Member | Kind | Notes |
|---|---|---|
| `revealErrors` | `input(false)` | R8 e |
| `parametersChange` | `output<ParameterDefinition[] \| null>()` | R7 |
| `rows` | `signal<ParameterRowDraft[]>([newParameterRow(1)])` | replaced, never mutated |
| `nextId` | private counter | starts at 2 |
| `touchedLabels` | `signal<ReadonlySet<number>>` | row ids whose label blurred (R8 a, b) |
| `validation` | `computed(() => validateParameterRows(rows()))` | |
| `types` | `EDITOR_PARAMETER_TYPES` | drives the type `<select>` (R6 a) |
| `atRowLimit` | `computed(() => rows().length >= PARAMETER_ROWS_MAX)` | disables Add, shows the hint (R12) |

Methods: `addRow()` (no-op when `atRowLimit()`, R12 c), `removeRow(id)` (no-op when one row), `setLabel(id, v)`, `setType(id, t)` (only `type`
changes, S9), `setMin(id, v)`, `setMax(id, v)`, `markLabelTouched(id)`, `labelErrorFor(id)` (hides
`label_required` unless touched or `revealErrors()`), `fieldErrorsFor(id)`.

Emission (R7): an `effect` reads `validation().value`, serializes it with `JSON.stringify`, and calls
`parametersChange.emit(value)` only when the string differs from the last emitted one (initial sentinel
`undefined`, so creation always emits once). Property order is fixed by `build`, so string equality is
structural equality.

Focus (R5 b, e, f): label inputs carry `data-row-id`; a `viewChildren` query of `ElementRef<HTMLInputElement>`
plus `afterNextRender` focuses the target after the list re-renders. After remove: the previous row's label, or
the new first row when row 1 was removed.

Template: `<fieldset>` wrapper with a visible legend; `@for (row of rows(); track row.id; let i = $index)`; inside
each row an `@switch (row.type)` with `@case ('knob')` rendering min/max and `@case ('switch')` rendering
nothing. Inputs are plain `<input>` with `(input)`/`(blur)` handlers (no Forms module), as in F36. Min/max are
`type="text" inputmode="numeric"`, not `type="number"`: a number input reports `''` for `1e`/`-` partials and
silently accepts `1e3`, which would hide S8's errors. The label input has **no `maxlength`**: it counts UTF-16
units, so it would cut a 255-code-point label with emoji short and silently truncate pastes instead of showing
`label_too_long`.

Add button: `[disabled]="atRowLimit()"`, `[attr.aria-describedby]="atRowLimit() ? 'param-limit-hint' : null"`;
the hint `<p id="param-limit-hint" data-testid="parameter-limit-hint">` renders only while `atRowLimit()`
(R12).

Error paths: the validator and key derivation are total (never throw). The component has no async work and no
injected services, so there is nothing to catch (R10).

## 5. Discarded alternatives

1. **Reactive Forms `FormArray`** — rejected: the codebase uses signals for state (`docs/conventions.md`) and no
   component imports `ReactiveFormsModule` (login, register and the save-song dialog use template `FormsModule`;
   F36 uses plain inputs with signals); a FormArray would also duplicate validation the pure validator already
   does.
2. **Letting users see or edit keys** — rejected by the human (2026-10-20): keys are an internal identifier;
   deriving them removes a whole class of "label and key disagree" errors.
3. **One component per parameter type** (`KnobRow`, `SwitchRow`) — rejected for F41: rows share 90% of their
   markup (label, type, remove) and the only per-type difference is one field group; an `@case` per type plus the
   registry gives F42 the same extension point with less indirection.
4. **Emitting on every change, or exposing a `submit()` method instead of an output** — rejected: F44 needs live
   validity to enable its submit button, and emitting identical results on each keystroke makes the parent's
   change handling noisy (S11).
5. **Hiding the Add button at 30 rows, or a list-level `too_many` error** — rejected: hiding moves the layout
   and leaves no place to explain why; an error would describe a state the UI cannot reach. Disabled plus a hint
   is the decided behavior (S6).
6. **A `maxlength="255"` attribute instead of `label_too_long`** — rejected: see §4 (UTF-16 units, silent
   truncation).
7. **A free-form JSON textarea for parameters** — rejected: non-technical users would have to know the backend
   shape; errors would be raw parse messages.

## 6. Files to touch

| File | Change |
|---|---|
| `src/app/pedal-catalog/parameter-key.ts` (+ `.spec.ts`) | new — R1 |
| `src/app/pedal-catalog/pedal-parameters.ts` (+ `.spec.ts`) | new — types, registry, validator (R2-R4) |
| `src/app/pedal-catalog/pedal-parameter-editor/pedal-parameter-editor.{ts,html,spec.ts}` | new — component (R5-R10, R12) |
| `src/app/pedal-catalog/i18n-parity.spec.ts` | add `pedalParameters` cases (R11) |
| `public/i18n/en.json`, `public/i18n/es.json` | new `pedalParameters` namespace |

Not touched (P1): every other file under `src/app/pedal-catalog/`, `src/app/app.routes.ts`, every page.

Estimated production code: ~300 lines (validator/registry/key ~90, component ~90 TS + ~120 HTML).

## 7. Test mapping (grouped, see `docs/specs.md` "Coverage granularity")

| Requirement(s) | Test file | Shape |
|---|---|---|
| R1 a-h | `parameter-key.spec.ts` | `it.each` |
| R2 a-i, R3 a-j, R4 a-h | `pedal-parameters.spec.ts` | `it.each` per rule; R4 f uses a verbatim copy of the backend's `parseParameterDefinitions` in a test-only helper (`backend-parameters.fixture.ts` beside the spec, with the source path and copy date in a comment) |
| R5-R10, R12 | `pedal-parameter-editor.spec.ts` | TestBed with a host component capturing emissions, `provideHttpClientTesting` for R10 a; one `describe` per rule |
| R11 | `i18n-parity.spec.ts` | existing helpers, new `describe` |
| P1 | existing specs listed in requirements P1 | unchanged, green; `git diff --stat` shows no change to those files |

## Visual direction

Written with the `frontend-design:frontend-design` skill loaded. The editor is a working form inside a future
create-pedal page, so it inherits F36's language (slate surfaces, indigo actions, red-only-for-errors, `text-sm`
body / `text-xs` controls) rather than introducing a new one. The one distinctive element is the **type glyph
plate** at the start of each row: the same dark stomp-plate F36 uses for its footswitch mark, drawing either a
knob (a dial with a pointer) or a toggle switch, so the list reads as the pedal's own control surface, and the
glyph changes the moment the type changes. Everything else stays quiet.

### Palette (literal classes)

- Wrapper `<fieldset class="min-w-0">`; legend `text-sm font-medium text-slate-700 dark:text-slate-300`; hint
  under it `mt-1 text-xs text-slate-500 dark:text-slate-400`.
- Row list: `mt-2 divide-y divide-slate-200 rounded-lg bg-white ring-1 ring-inset ring-slate-200
  dark:divide-slate-700 dark:bg-slate-800 dark:ring-slate-700` (F36 list).
- Row: `<fieldset class="min-w-0 px-3 py-3" data-testid="parameter-row">` with an `sr-only` legend
  (`row_legend`).
- Type glyph plate: `flex size-8 shrink-0 items-center justify-center rounded-md bg-slate-700
  shadow-[inset_0_-2px_0_rgba(0,0,0,0.25)] dark:bg-slate-600`, containing
  `<svg viewBox="0 0 12 12" class="size-4 text-slate-200" aria-hidden="true">`:
  - knob: circle `cx=6 cy=6 r=4.5` `fill="currentColor" fill-opacity="0.25" stroke="currentColor"
    stroke-opacity="0.7"`, pointer line `x1=6 y1=6 x2=6 y2=2.5` `stroke="currentColor" stroke-width="1.5"
    stroke-linecap="round"`.
  - switch: rounded rect `x=2 y=4 width=8 height=4 rx=2` `fill="none" stroke="currentColor"
    stroke-opacity="0.7"`, circle `cx=8 cy=6 r=1.5` `fill="currentColor"`.
- Field label: `text-xs font-medium text-slate-600 dark:text-slate-400`.
- Text inputs (label, min, max): `mt-1 block w-full rounded-md bg-white px-3 py-2 text-sm text-slate-900 ring-1
  ring-inset ring-slate-300 placeholder:text-slate-400 focus:outline-2 focus:outline-indigo-600
  aria-[invalid=true]:ring-red-500 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-600` (F36 label input);
  min/max add `tabular-nums`.
- Type select: same classes as the text inputs plus `pr-8`.
- Field error: `mt-1 text-xs text-red-600 dark:text-red-400` with an `id` (`param-<rowId>-label-error`,
  `param-<rowId>-range-error`) referenced by the inputs' `aria-describedby`.
- Remove button (icon only): `inline-flex size-8 shrink-0 items-center justify-center rounded-md text-slate-500
  ring-1 ring-inset ring-slate-300 hover:bg-slate-50 hover:text-red-700 dark:text-slate-400 dark:ring-slate-600
  dark:hover:bg-slate-700 dark:hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2
  focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-40
  disabled:hover:bg-transparent disabled:hover:text-slate-500`, with an `×` drawn as an inline 12px SVG
  (`aria-hidden`), `aria-label` from `remove_aria`/`remove_aria_unnamed`.
- Add button: `mt-2 flex w-full items-center justify-center gap-2 rounded-lg border border-dashed
  border-slate-300 px-3 py-2 text-xs font-medium text-indigo-700 hover:border-indigo-400 hover:bg-indigo-50/50
  dark:border-slate-600 dark:text-indigo-300 dark:hover:border-indigo-500 dark:hover:bg-indigo-950/30
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600`, text prefixed by a
  12px plus SVG (`aria-hidden`).

### Type

The app's existing sans stack only; no new typefaces. Body/inputs `text-sm`, labels/errors/buttons `text-xs`,
`tabular-nums` on min/max. Sentence case everywhere, no all-caps labels.

### Layout per breakpoint

- `< sm` (640px): row is a grid `grid grid-cols-[2rem_minmax(0,1fr)_2rem] gap-x-3 gap-y-2`: plate, label field,
  Remove on the first line; type select and (knob only) min/max on a second line spanning columns 2-3 as
  `grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] gap-2` (switch: select spans the full width).
- `≥ sm`: single line `sm:grid-cols-[2rem_minmax(0,1fr)_8rem_5rem_5rem_2rem] sm:items-start`: plate, label,
  type, min, max, Remove. Switch rows leave the min/max cells empty (an empty `sm:col-span-2` div) so labels and
  types stay aligned across rows. Plate and Remove align with the inputs (`sm:mt-5` to clear the field labels).
- Field labels are visible on every row (no table header), so a row reads correctly when it wraps.
- No horizontal overflow at 375px: every grid track is `minmax(0, …)` or fixed, inputs are `w-full`.

### Interaction states

- Hover: Remove turns red text; Add gets the indigo border and tint; rows have no hover (not clickable).
- Focus: every control has the indigo `focus`/`focus-visible` outline.
- Selected: the type `<select>` shows its value; the plate glyph reflects it.
- Disabled: Remove when one row (`disabled:opacity-40`, no hover change); Add at 30 rows (R12): add
  `disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-slate-300 disabled:hover:bg-transparent
  dark:disabled:hover:border-slate-600` to the Add classes. Limit hint under it:
  `mt-1 text-xs text-slate-500 dark:text-slate-400` (neutral, not red: it is not an error).
- Invalid: `aria-invalid="true"` turns the input ring red; message under the field.

### Motion

None. A form row appearing or disappearing is already visible; no entrance or exit animation.

### Accessibility

- Outer `<fieldset>` with `legend`; each row its own `<fieldset>` with an `sr-only` legend `row_legend`
  (`Parameter {{position}}`), so the repeated "Name", "Type", "Min", "Max" labels are disambiguated.
- Every input has a `<label for>`; ids are `param-<rowId>-label|type|min|max`.
- Remove buttons: `aria-label` = `remove_aria` with the trimmed label, or `remove_aria_unnamed` with the
  position when the label is blank.

### UI copy (new namespace `pedalParameters`)

| Key | en | es |
|---|---|---|
| `legend` | Parameters | Parámetros |
| `hint` | Add each knob and switch the pedal has, named as printed on it. | Agrega cada perilla e interruptor del pedal, con el nombre impreso en él. |
| `row_legend` | Parameter {{position}} | Parámetro {{position}} |
| `label_field` | Name | Nombre |
| `label_placeholder` | e.g. Feedback | p. ej. Feedback |
| `type_field` | Type | Tipo |
| `types.knob` | Knob | Perilla |
| `types.switch` | Switch | Interruptor |
| `min_field` | Min | Mín. |
| `max_field` | Max | Máx. |
| `add` | Add parameter | Agregar parámetro |
| `remove_aria` | Remove {{label}} | Quitar {{label}} |
| `remove_aria_unnamed` | Remove parameter {{position}} | Quitar parámetro {{position}} |
| `errors.label_required` | Enter a name for this parameter. | Escribe un nombre para este parámetro. |
| `errors.label_unsupported` | Use at least one letter or number. | Usa al menos una letra o un número. |
| `errors.label_duplicate` | Another parameter already has this name. | Otro parámetro ya tiene este nombre. |
| `errors.min_invalid` | Min must be a whole number. | El mínimo debe ser un número entero. |
| `errors.max_invalid` | Max must be a whole number. | El máximo debe ser un número entero. |
| `errors.range_invalid` | Min must be lower than max. | El mínimo debe ser menor que el máximo. |
| `errors.label_too_long` | Use 255 characters or fewer. | Usa 255 caracteres o menos. |
| `limit_reached` | You can add up to 30 parameters. | Puedes agregar hasta 30 parámetros. |
