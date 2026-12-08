// F41 `pedal_parameter_editor` — types, type registry and pure validator
// for the parameter editor. The backend contract lives in
// `../backend/src/pedals/pedal-parameters.ts`; the union here mirrors
// it verbatim, including `selector`, so F42 can extend the editor
// without changing the wire shape. This file only depends on F36's
// `LABEL_MAX_CODE_POINTS` constant; the attach-draft types stay
// untouched (P1).

import { LABEL_MAX_CODE_POINTS } from './attach-draft';
import { deriveParameterKey } from './parameter-key';

export type ParameterDefinition =
  | { key: string; label: string; type: 'knob'; min: number; max: number }
  | { key: string; label: string; type: 'switch' }
  | { key: string; label: string; type: 'selector'; options: string[] };

export type ParameterType = ParameterDefinition['type'];

/** Types the editor offers. F42 adds `'selector'`. */
export type EditorParameterType = Extract<ParameterType, 'knob' | 'switch'>;

export interface ParameterRowDraft {
  id: number;
  type: EditorParameterType;
  label: string;
  min: string;
  max: string;
}

export type LabelError =
  | 'label_required'
  | 'label_too_long'
  | 'label_unsupported'
  | 'label_duplicate';

export type RangeFieldError = 'min_invalid' | 'max_invalid' | 'range_invalid';

export interface RowErrors {
  label: LabelError | null;
  fields: RangeFieldError[];
}

export interface ParameterValidation {
  value: ParameterDefinition[] | null;
  rowErrors: ReadonlyMap<number, RowErrors>;
}

export const KNOB_DEFAULT_MIN = 0;
export const KNOB_DEFAULT_MAX = 10;
export const PARAMETER_ROWS_MAX = 30;

const INTEGER_RE = /^-?\d+$/;

export function newParameterRow(id: number): ParameterRowDraft {
  return {
    id,
    type: 'knob',
    label: '',
    min: KNOB_DEFAULT_MIN.toString(),
    max: KNOB_DEFAULT_MAX.toString(),
  };
}

export function parseIntegerDraft(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return null;
  return parsed === 0 ? 0 : parsed;
}

function validateKnobRange(row: ParameterRowDraft): RangeFieldError[] {
  if (row.type !== 'knob') return [];
  const errors: RangeFieldError[] = [];
  const min = parseIntegerDraft(row.min);
  const max = parseIntegerDraft(row.max);
  if (min === null) errors.push('min_invalid');
  if (max === null) errors.push('max_invalid');
  if (min !== null && max !== null && min >= max) errors.push('range_invalid');
  return errors;
}

interface ParameterTypeSpec<T extends EditorParameterType> {
  type: T;
  validateFields(row: ParameterRowDraft): RangeFieldError[];
  build(key: string, label: string, row: ParameterRowDraft): Extract<ParameterDefinition, { type: T }>;
}

function buildKnob(
  key: string,
  label: string,
  row: ParameterRowDraft,
): Extract<ParameterDefinition, { type: 'knob' }> {
  return {
    key,
    label,
    type: 'knob',
    min: parseIntegerDraft(row.min) as number,
    max: parseIntegerDraft(row.max) as number,
  };
}

function buildSwitch(
  key: string,
  label: string,
): Extract<ParameterDefinition, { type: 'switch' }> {
  return { key, label, type: 'switch' };
}

const TYPE_SPECS: { [T in EditorParameterType]: ParameterTypeSpec<T> } = {
  knob: { type: 'knob', validateFields: validateKnobRange, build: buildKnob },
  switch: { type: 'switch', validateFields: () => [], build: buildSwitch },
};

export const EDITOR_PARAMETER_TYPES: readonly EditorParameterType[] = [
  'knob',
  'switch',
];

export function validateParameterRows(
  rows: readonly ParameterRowDraft[],
): ParameterValidation {
  const rowErrors = new Map<number, RowErrors>();
  const seenKeys = new Set<string>();
  let hasError = false;

  // Pass 1 — label checks. Rows with `label_required`, `label_too_long`
  // or `label_unsupported` do not participate in duplicate detection
  // (R2 i); they still produce the per-row error.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const trimmed = row.label.trim();
    let labelError: LabelError | null = null;
    if (trimmed.length === 0) {
      labelError = 'label_required';
    } else if ([...trimmed].length > LABEL_MAX_CODE_POINTS) {
      labelError = 'label_too_long';
    } else {
      const key = deriveParameterKey(trimmed);
      if (key === '') {
        labelError = 'label_unsupported';
      } else if (seenKeys.has(key)) {
        labelError = 'label_duplicate';
      } else {
        seenKeys.add(key);
      }
    }
    if (labelError !== null) hasError = true;
    rowErrors.set(row.id, {
      label: labelError,
      fields: rowErrors.get(row.id)?.fields ?? [],
    });
  }

  // Pass 2 — per-type field validation. Always runs (a knob whose label
  // is invalid still surfaces its range errors so they can be fixed
  // in parallel), but the overall result is `null` whenever any label
  // or range error exists.
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const fields = TYPE_SPECS[row.type].validateFields(row);
    if (fields.length > 0) hasError = true;
    const existing = rowErrors.get(row.id);
    rowErrors.set(row.id, {
      label: existing?.label ?? null,
      fields,
    });
  }

  let value: ParameterDefinition[] | null = null;
  if (!hasError && rows.length > 0 && rows.length <= PARAMETER_ROWS_MAX) {
    value = rows.map((row) => {
      const trimmed = row.label.trim();
      const key = deriveParameterKey(trimmed);
      return TYPE_SPECS[row.type].build(key, trimmed, row);
    });
  }

  return { value, rowErrors };
}

export function buildParameterDefinitions(
  rows: readonly ParameterRowDraft[],
): ParameterDefinition[] | null {
  return validateParameterRows(rows).value;
}