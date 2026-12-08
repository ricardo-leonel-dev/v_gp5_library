// F41 `pedal_parameter_editor` — the create-pedal form's parameter
// editor. Owns a list of `ParameterRowDraft`s (label, type, min/max
// drafts), runs the pure validator in `pedal-parameters.ts`, and emits
// the resulting `ParameterDefinition[] | null` whenever it changes.
// Has no services and no I/O (R10); the only state is local to the
// editor. F44 mounts this on the create-pedal page; nothing in
// production mounts it today (S13).

import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  EDITOR_PARAMETER_TYPES,
  KNOB_DEFAULT_MAX,
  KNOB_DEFAULT_MIN,
  PARAMETER_ROWS_MAX,
  newParameterRow,
  validateParameterRows,
  type EditorParameterType,
  type LabelError,
  type ParameterDefinition,
  type ParameterRowDraft,
  type RangeFieldError,
} from '../pedal-parameters';

@Component({
  selector: 'app-pedal-parameter-editor',
  imports: [TranslocoDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pedal-parameter-editor.html',
})
export class PedalParameterEditor {
  readonly revealErrors = input(false);

  readonly parametersChange = output<ParameterDefinition[] | null>();

  protected readonly types = EDITOR_PARAMETER_TYPES;
  protected readonly knobDefaultMin = KNOB_DEFAULT_MIN;
  protected readonly knobDefaultMax = KNOB_DEFAULT_MAX;
  protected readonly rowLimit = PARAMETER_ROWS_MAX;

  protected readonly rows = signal<ParameterRowDraft[]>([newParameterRow(1)]);
  protected readonly touchedLabels = signal<ReadonlySet<number>>(new Set());
  private nextId = 2;

  // `null` means: nothing to focus after next render. `'new'` means:
  // focus the row that is the last one after the next render. Any other
  // value means: focus that row id after the next render (a row that
  // existed before the change).
  private readonly pendingFocus = signal<number | 'new' | null>(null);

  protected readonly validation = computed(() => validateParameterRows(this.rows()));
  protected readonly atRowLimit = computed(() => this.rows().length >= PARAMETER_ROWS_MAX);

  protected readonly labelInputs =
    viewChildren<ElementRef<HTMLInputElement>>('rowLabelInput');

  private readonly injector = inject(Injector);

  constructor() {
    // R7 — emit when the validation result changes (creation included;
    // sentinel `undefined` ensures the first run always emits).
    let lastEmittedJson: string | undefined;
    effect(() => {
      const value = this.validation().value;
      const json = JSON.stringify(value);
      if (json !== lastEmittedJson) {
        lastEmittedJson = json;
        this.parametersChange.emit(value);
      }
    });

    // Focus the row whose id was set in `pendingFocus`, after Angular
    // has rendered the updated list. The effect re-runs whenever
    // `pendingFocus` becomes non-null, so it covers add and remove.
    effect(() => {
      const target = this.pendingFocus();
      if (target === null) return;
      afterNextRender(
        () => {
          const id =
            target === 'new'
              ? this.rows().at(-1)?.id
              : target;
          this.pendingFocus.set(null);
          if (id === undefined) return;
          for (const ref of this.labelInputs()) {
            const el = ref.nativeElement;
            if (Number(el.dataset['rowId']) === id) {
              el.focus();
              return;
            }
          }
        },
        { injector: this.injector },
      );
    });
  }

  // R5 a, R12 — Add. No-op at the row limit (R12 c).
  protected addRow(): void {
    if (this.atRowLimit()) return;
    const id = this.nextId++;
    this.rows.update((rows) => [...rows, newParameterRow(id)]);
    this.pendingFocus.set('new');
  }

  // R5 c–f — Remove. No-op with one row; focus moves to the previous
  // row, or to the new row 1 when row 1 was removed.
  protected removeRow(id: number): void {
    if (this.rows().length <= 1) return;
    const idx = this.rows().findIndex((r) => r.id === id);
    if (idx === -1) return;
    const newRows = this.rows().filter((r) => r.id !== id);
    this.rows.set(newRows);
    const prevId = idx > 0 ? newRows[idx - 1]?.id : newRows[0]?.id;
    if (prevId !== undefined) this.pendingFocus.set(prevId);
  }

  // R2 — label input
  protected onLabelInput(value: string, id: number): void {
    this.rows.update((rows) =>
      rows.map((r) => (r.id === id ? { ...r, label: value } : r)),
    );
  }

  // R8 a, b — track touched labels to gate `label_required`.
  protected onLabelBlur(id: number): void {
    if (this.touchedLabels().has(id)) return;
    const next = new Set(this.touchedLabels());
    next.add(id);
    this.touchedLabels.set(next);
  }

  // R6, S9 — type change; min/max drafts persist on the row even when
  // the visible fields are gone.
  protected onTypeChange(value: string, id: number): void {
    if (value !== 'knob' && value !== 'switch') return;
    const next: EditorParameterType = value;
    this.rows.update((rows) =>
      rows.map((r) => (r.id === id ? { ...r, type: next } : r)),
    );
  }

  protected onMinInput(value: string, id: number): void {
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, min: value } : r)));
  }

  protected onMaxInput(value: string, id: number): void {
    this.rows.update((rows) => rows.map((r) => (r.id === id ? { ...r, max: value } : r)));
  }

  // R8 — `label_required` only when the row has been blurred OR
  // `revealErrors` is true. Other errors are always shown.
  protected labelErrorFor(rowId: number): LabelError | null {
    const err = this.validation().rowErrors.get(rowId)?.label ?? null;
    if (err !== 'label_required') return err;
    if (this.revealErrors()) return err;
    return this.touchedLabels().has(rowId) ? err : null;
  }

  protected fieldErrorsFor(rowId: number): readonly RangeFieldError[] {
    return this.validation().rowErrors.get(rowId)?.fields ?? [];
  }

  protected minAria(rowId: number): string | null {
    const errs = this.fieldErrorsFor(rowId);
    if (errs.includes('min_invalid') || errs.includes('range_invalid')) {
      return 'true';
    }
    return null;
  }

  protected maxAria(rowId: number): string | null {
    const errs = this.fieldErrorsFor(rowId);
    if (errs.includes('max_invalid') || errs.includes('range_invalid')) {
      return 'true';
    }
    return null;
  }

  protected labelAria(rowId: number): string | null {
    return this.labelErrorFor(rowId) ? 'true' : null;
  }

  protected labelDescribedBy(rowId: number): string | null {
    return this.labelErrorFor(rowId) ? `parameter-label-error-${rowId}` : null;
  }

  protected rangeDescribedBy(rowId: number): string | null {
    return this.fieldErrorsFor(rowId).length > 0
      ? `parameter-range-error-${rowId}`
      : null;
  }

  protected removeAriaKey(row: ParameterRowDraft): 'remove_aria' | 'remove_aria_unnamed' {
    return row.label.trim().length > 0 ? 'remove_aria' : 'remove_aria_unnamed';
  }

  protected removeAriaLabel(row: ParameterRowDraft): string {
    return row.label.trim();
  }

  protected addDisabled(): boolean {
    return this.atRowLimit();
  }

  protected addDescribedBy(): string | null {
    return this.atRowLimit() ? 'parameter-limit-hint' : null;
  }

  protected removeDisabled(): boolean {
    return this.rows().length <= 1;
  }

  // For templates that need a 1-based row position (a11y `row_legend`).
  protected position(index: number): number {
    return index + 1;
  }

  protected rowTypeName(type: EditorParameterType): string {
    return `pedalParameters.types.${type}`;
  }

  // Helper used by the template for the legend / hint data-testids.
  protected readonly _legendMarker = viewChild<ElementRef<HTMLElement>>('legendMarker');
}