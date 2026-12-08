import { describe, expect, it } from 'vitest';
import { deriveParameterKey } from './parameter-key';

// F41 R1 — `deriveParameterKey` (design §2.2): trim, lowercase,
// NFD-decompose, drop combining marks, collapse runs of non-`[a-z0-9]`
// to one `_`, strip leading/trailing `_`. R1 a–h are pinned cases
// from the requirements table; S3–S5 add edge cases (S3: collapsing runs
// and stripping edges; S5: a label that yields the empty key).
describe('deriveParameterKey (F41 R1)', () => {
  it.each([
    { name: 'a', label: 'Level', want: 'level' },
    { name: 'b', label: 'Duration Time', want: 'duration_time' },
    { name: 'c', label: '  Modé  ', want: 'mode' },
    { name: 'd', label: 'Nivel (dB)', want: 'nivel_db' },
    { name: 'e', label: 'Tone--Bass / Treble', want: 'tone_bass_treble' },
    { name: 'f', label: 'Ñandú 2', want: 'nandu_2' },
    { name: 'g', label: '!!!', want: '' },
    { name: 'h', label: '日本', want: '' },
  ])('case $name ($label) → $want', ({ label, want }) => {
    expect(deriveParameterKey(label)).toBe(want);
  });

  it('S3 — runs of non-alphanumeric characters collapse to a single underscore', () => {
    expect(deriveParameterKey('a   b')).toBe('a_b');
    expect(deriveParameterKey('a!!!b???c')).toBe('a_b_c');
  });

  it('S3 — leading and trailing underscores are stripped', () => {
    expect(deriveParameterKey('  --foo--  ')).toBe('foo');
    expect(deriveParameterKey('---')).toBe('');
  });

  it('S4 — Tone, "tone ", and Toné all derive the same key (duplicate detection uses keys)', () => {
    expect(deriveParameterKey('Tone')).toBe('tone');
    expect(deriveParameterKey('tone ')).toBe('tone');
    expect(deriveParameterKey('Toné')).toBe('tone');
  });

  it('S5 — a label whose key would be empty returns null-like behavior via empty string (caller rejects)', () => {
    expect(deriveParameterKey('!!!')).toBe('');
    expect(deriveParameterKey('日本')).toBe('');
  });
});