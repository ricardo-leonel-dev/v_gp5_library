import { describe, expect, it } from 'vitest';
import { parseParameterDefinitions } from './backend-parameters.fixture';
import {
  KNOB_DEFAULT_MAX,
  KNOB_DEFAULT_MIN,
  PARAMETER_ROWS_MAX,
  buildParameterDefinitions,
  newParameterRow,
  parseIntegerDraft,
  validateParameterRows,
  type ParameterRowDraft,
} from './pedal-parameters';

// F41 R2 + R3 — pure validator for the editor. `validateParameterRows`
// is the source of truth for both label and range errors; the component
// reads `rowErrors` to decide what to show. `parseIntegerDraft` follows
// S8 (base-10 integers within the safe-integer range; no decimals,
// exponents, blanks, or leading `+`).
describe('parseIntegerDraft (F41 R3 / S8)', () => {
  it.each([
    { name: 'zero', raw: '0', want: 0 },
    { name: 'positive', raw: '7', want: 7 },
    { name: 'negative', raw: '-5', want: -5 },
    { name: 'leading minus zero', raw: '-0', want: 0 },
    { name: 'whitespace-padded positive', raw: '  7  ', want: 7 },
    { name: 'max safe integer', raw: `${Number.MAX_SAFE_INTEGER}`, want: Number.MAX_SAFE_INTEGER },
    { name: 'min safe integer', raw: `${Number.MIN_SAFE_INTEGER}`, want: Number.MIN_SAFE_INTEGER },
  ])('case $name ($raw) → $want', ({ raw, want }) => {
    expect(parseIntegerDraft(raw)).toBe(want);
  });

  it.each([
    { name: 'blank', raw: '' },
    { name: 'whitespace only', raw: '   ' },
    { name: 'decimal', raw: '2.5' },
    { name: 'leading plus', raw: '+5' },
    { name: 'exponent', raw: '1e3' },
    { name: 'partial exponent', raw: '1e' },
    { name: 'above max safe integer', raw: '9007199254740992' },
    { name: 'below min safe integer', raw: '-9007199254740993' },
    { name: 'letter', raw: 'x' },
    { name: 'mixed', raw: '7a' },
  ])('case $name ($raw) → null', ({ raw }) => {
    expect(parseIntegerDraft(raw)).toBeNull();
  });
});

describe('R2 — valid parameter label (validateParameterRows)', () => {
  function row(label: string, id = 1, type: 'knob' | 'switch' = 'knob'): ParameterRowDraft {
    return { id, type, label, min: KNOB_DEFAULT_MIN.toString(), max: KNOB_DEFAULT_MAX.toString() };
  }

  it.each([
    {
      name: 'a: row 1 blank',
      rows: [row('')],
      id: 1,
      label: 'label_required',
      value: null,
    },
    {
      name: 'a: row 1 only spaces',
      rows: [row('   ')],
      id: 1,
      label: 'label_required',
      value: null,
    },
    {
      name: 'b: row 1 !!! (unsupported label)',
      rows: [row('!!!')],
      id: 1,
      label: 'label_unsupported',
      value: null,
    },
    {
      name: 'c: Tone then "tone " duplicate',
      rows: [row('Tone', 1), row('tone ', 2)],
      id: 2,
      label: 'label_duplicate',
      value: null,
    },
    {
      name: 'd: Mode then Level then Modé — row 3 duplicates',
      rows: [row('Mode', 1), row('Level', 2), row('Modé', 3)],
      id: 3,
      label: 'label_duplicate',
      value: null,
    },
    {
      name: 'e: Level + Feedback — no label errors',
      rows: [row('Level', 1), row('Feedback', 2)],
      id: 1,
      label: null,
      value: [
        { key: 'level', label: 'Level', type: 'knob', min: 0, max: 10 },
        { key: 'feedback', label: 'Feedback', type: 'knob', min: 0, max: 10 },
      ],
    },
    {
      name: 'f: precedence — blank row 1 reports label_required, not label_duplicate even with later dup',
      rows: [row('', 1), row('tone ', 2)],
      id: 1,
      label: 'label_required',
      value: null,
    },
    {
      name: 'g: 256 code points → label_too_long',
      rows: [row('a'.repeat(256), 1)],
      id: 1,
      label: 'label_too_long',
      value: null,
    },
    {
      name: 'h: 254 emoji + 1 a (255 code points, 509 UTF-16 units) → no error',
      rows: [row('😀'.repeat(254) + 'a', 1)],
      id: 1,
      label: null,
      value: [
        {
          key: 'a',
          label: '😀'.repeat(254) + 'a',
          type: 'knob',
          min: 0,
          max: 10,
        },
      ],
    },
    {
      name: 'h: padded 255 code points → no error',
      rows: [row('  ' + 'a'.repeat(255) + '  ', 1)],
      id: 1,
      label: null,
      value: [{ key: 'a'.repeat(255), label: 'a'.repeat(255), type: 'knob', min: 0, max: 10 }],
    },
    {
      name: 'i: two 256-code-point labels → label_too_long on both, no duplicate',
      rows: [row('a'.repeat(256), 1), row('a'.repeat(256), 2)],
      id: 1,
      label: 'label_too_long',
      value: null,
      expectAlso: { 2: 'label_too_long' },
    },
  ])(
    'case $name',
    ({ rows, id, label, value, expectAlso }) => {
      const result = validateParameterRows(rows);
      expect(result.value).toEqual(value);
      expect(result.rowErrors.get(id)?.label ?? null).toBe(label);
      if (expectAlso) {
        for (const [otherId, otherLabel] of Object.entries(expectAlso)) {
          expect(result.rowErrors.get(Number(otherId))?.label ?? null).toBe(otherLabel);
        }
      }
    },
  );
});

describe('R3 — valid knob range (validateParameterRows)', () => {
  function knob(label: string, id: number, min: string, max: string): ParameterRowDraft {
    return { id, type: 'knob', label, min, max };
  }
  function sw(label: string, id: number): ParameterRowDraft {
    return { id, type: 'switch', label, min: '0', max: '10' };
  }

  it.each([
    {
      name: 'a: new knob row uses defaults 0/10',
      rows: [knob('Level', 1, '0', '10')],
      id: 1,
      fields: [],
      value: [{ key: 'level', label: 'Level', type: 'knob', min: 0, max: 10 }],
    },
    {
      name: 'b: -5/5 accepted',
      rows: [knob('Gain', 1, '-5', '5')],
      id: 1,
      fields: [],
      value: [{ key: 'gain', label: 'Gain', type: 'knob', min: -5, max: 5 }],
    },
    {
      name: 'c: blank min → min_invalid',
      rows: [knob('Level', 1, '', '10')],
      id: 1,
      fields: ['min_invalid'],
      value: null,
    },
    {
      name: 'd: decimal max → max_invalid',
      rows: [knob('Level', 1, '0', '2.5')],
      id: 1,
      fields: ['max_invalid'],
      value: null,
    },
    {
      name: 'e: leading + min → min_invalid',
      rows: [knob('Level', 1, '+5', '10')],
      id: 1,
      fields: ['min_invalid'],
      value: null,
    },
    {
      name: 'e: exponent min → min_invalid',
      rows: [knob('Level', 1, '1e3', '10')],
      id: 1,
      fields: ['min_invalid'],
      value: null,
    },
    {
      name: 'f: above max safe integer → max_invalid',
      rows: [knob('Level', 1, '0', '9007199254740992')],
      id: 1,
      fields: ['max_invalid'],
      value: null,
    },
    {
      name: 'g: equal min/max → range_invalid',
      rows: [knob('Level', 1, '5', '5')],
      id: 1,
      fields: ['range_invalid'],
      value: null,
    },
    {
      name: 'h: min > max → range_invalid',
      rows: [knob('Level', 1, '8', '3')],
      id: 1,
      fields: ['range_invalid'],
      value: null,
    },
    {
      name: 'i: both drafts "x" → min_invalid and max_invalid (no range_invalid)',
      rows: [knob('Level', 1, 'x', 'x')],
      id: 1,
      fields: ['min_invalid', 'max_invalid'],
      value: null,
    },
    {
      name: 'j: switch row with blank min/max drafts — no range error',
      rows: [{ id: 1, type: 'switch' as const, label: 'Bypass', min: '', max: '' }],
      id: 1,
      fields: [],
      value: [{ key: 'bypass', label: 'Bypass', type: 'switch' }],
    },
  ])('case $name', ({ rows, id, fields, value }) => {
    const result = validateParameterRows(rows);
    expect(result.value).toEqual(value);
    expect(result.rowErrors.get(id)?.fields ?? []).toEqual(fields);
  });

  it('switch rows also accept any min/max drafts (R3 j side-channel)', () => {
    const result = validateParameterRows([sw('Bypass', 1)]);
    expect(result.value).toEqual([{ key: 'bypass', label: 'Bypass', type: 'switch' }]);
    expect(result.rowErrors.get(1)?.fields).toEqual([]);
  });
});

describe('R4 — parameter list result (buildParameterDefinitions)', () => {
  it.each([
    {
      name: 'a: knob Level 0/10 + switch Bypass',
      rows: [
        { id: 1, type: 'knob' as const, label: 'Level', min: '0', max: '10' },
        { id: 2, type: 'switch' as const, label: 'Bypass', min: '0', max: '10' },
      ],
      want: [
        { key: 'level', label: 'Level', type: 'knob', min: 0, max: 10 },
        { key: 'bypass', label: 'Bypass', type: 'switch' },
      ],
    },
    {
      name: 'b: knob "  Feedback " → trimmed label + derived key',
      rows: [
        { id: 1, type: 'knob' as const, label: '  Feedback ', min: '0', max: '10' },
      ],
      want: [{ key: 'feedback', label: 'Feedback', type: 'knob', min: 0, max: 10 }],
    },
    {
      name: 'c: switch row with min/max drafts 3/1 — no min/max in output',
      rows: [
        { id: 1, type: 'switch' as const, label: 'Bypass', min: '3', max: '1' },
      ],
      want: [{ key: 'bypass', label: 'Bypass', type: 'switch' }],
    },
    {
      name: 'd: any row with R2 or R3 error → null',
      rows: [
        { id: 1, type: 'knob' as const, label: 'Level', min: '5', max: '5' },
      ],
      want: null,
    },
    {
      name: 'e: empty list → null',
      rows: [] as readonly ParameterRowDraft[],
      want: null,
    },
    {
      name: 'h: 31 otherwise valid rows → null',
      rows: Array.from({ length: PARAMETER_ROWS_MAX + 1 }, (_, i) => ({
        id: i + 1,
        type: 'knob' as const,
        label: `L${i + 1}`,
        min: '0',
        max: '10',
      })),
      want: null,
    },
  ])('case $name', ({ rows, want }) => {
    expect(buildParameterDefinitions(rows)).toEqual(want);
  });

  it('c: switch row with min/max drafts — output object has no min/max properties', () => {
    const out = buildParameterDefinitions([
      { id: 1, type: 'switch', label: 'Bypass', min: '3', max: '1' },
    ]) as ReadonlyArray<Record<string, unknown>>;
    expect(out).toHaveLength(1);
    expect('min' in out[0]!).toBe(false);
    expect('max' in out[0]!).toBe(false);
  });

  it('g: every output object only carries the documented keys', () => {
    const out = buildParameterDefinitions([
      { id: 1, type: 'knob', label: 'Level', min: '0', max: '10' },
      { id: 2, type: 'switch', label: 'Bypass', min: '0', max: '10' },
    ]) as ReadonlyArray<Record<string, unknown>>;
    for (const def of out) {
      const keys = Object.keys(def).sort();
      const allowed = ['key', 'label', 'max', 'min', 'type'];
      expect(keys.every((k) => allowed.includes(k))).toBe(true);
    }
  });

  it('f: outputs of a–c are accepted by a verbatim copy of the backend parser', () => {
    const outputs = [
      buildParameterDefinitions([
        { id: 1, type: 'knob', label: 'Level', min: '0', max: '10' },
        { id: 2, type: 'switch', label: 'Bypass', min: '0', max: '10' },
      ])!,
      buildParameterDefinitions([
        { id: 1, type: 'knob', label: '  Feedback ', min: '0', max: '10' },
      ])!,
      buildParameterDefinitions([
        { id: 1, type: 'switch', label: 'Bypass', min: '3', max: '1' },
      ])!,
    ];
    for (const value of outputs) {
      expect(parseParameterDefinitions(value)).toEqual({ ok: true, value });
    }
  });
});

describe('newParameterRow (R5 a, b)', () => {
  it('creates a knob row with blank label, min "0" and max "10"', () => {
    expect(newParameterRow(7)).toEqual({
      id: 7,
      type: 'knob',
      label: '',
      min: '0',
      max: '10',
    });
  });
});