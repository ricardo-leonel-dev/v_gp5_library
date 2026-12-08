// F41 R1 — `deriveParameterKey(label)` (design §2.2): trim, lowercase,
// NFD-decompose and drop combining marks, collapse runs of
// characters outside `[a-z0-9]` to a single `_`, then strip leading
// and trailing `_`. The result is used both to derive a backend
// `ParameterDefinition.key` and to detect duplicate labels (S4) and
// rejected ones (S5).

export function deriveParameterKey(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}