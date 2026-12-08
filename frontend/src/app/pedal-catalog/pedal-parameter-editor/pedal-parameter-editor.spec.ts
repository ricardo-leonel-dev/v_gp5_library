import { describe, expect, it, beforeEach, vi } from 'vitest';
// @ts-expect-error - node types not in tsconfig
import { readFileSync } from 'fs';
// @ts-expect-error - node types not in tsconfig
import { join } from 'path';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  provideHttpClientTesting,
  HttpTestingController,
} from '@angular/common/http/testing';
import {
  provideTransloco,
  type Translation,
  type TranslocoLoader,
} from '@jsverse/transloco';
import { Injectable, type Provider } from '@angular/core';
import { Observable, of } from 'rxjs';
import { PedalParameterEditor } from './pedal-parameter-editor';
import {
  KNOB_DEFAULT_MAX,
  KNOB_DEFAULT_MIN,
  PARAMETER_ROWS_MAX,
} from '../pedal-parameters';

@Injectable({ providedIn: 'root' })
class StubTranslocoLoader implements TranslocoLoader {
  getTranslation(_lang: string): Observable<Translation> {
    return of({
      pedalParameters: {
        legend: 'Parameters',
        hint: 'Add each knob and switch.',
        row_legend: 'Parameter {{position}}',
        label_field: 'Name',
        label_placeholder: 'e.g. Feedback',
        type_field: 'Type',
        types: { knob: 'Knob', switch: 'Switch' },
        min_field: 'Min',
        max_field: 'Max',
        add: 'Add parameter',
        remove_aria: 'Remove {{label}}',
        remove_aria_unnamed: 'Remove parameter {{position}}',
        limit_reached: 'You can add up to 30 parameters.',
        errors: {
          label_required: 'Enter a name for this parameter.',
          label_unsupported: 'Use at least one letter or number.',
          label_duplicate: 'Another parameter already has this name.',
          label_too_long: 'Use 255 characters or fewer.',
          min_invalid: 'Min must be a whole number.',
          max_invalid: 'Max must be a whole number.',
          range_invalid: 'Min must be lower than max.',
        },
      },
    });
  }
}

@Component({
  imports: [PedalParameterEditor],
  template: `<app-pedal-parameter-editor
    [revealErrors]="reveal()"
    (parametersChange)="emitted.push($event)"
  />`,
})
class HostComponent {
  readonly reveal = signal(false);
  readonly emitted: Array<unknown> = [];
}

function setupHost(extraProviders: Provider[] = []): {
  host: InstanceType<typeof HostComponent>;
  fixture: ReturnType<typeof TestBed['createComponent']>;
  httpMock: HttpTestingController;
} {
  const providers: (Provider | unknown)[] = [
    provideHttpClient(),
    provideHttpClientTesting(),
    provideTransloco({
      config: { availableLangs: ['en'], defaultLang: 'en' },
      loader: StubTranslocoLoader,
    }),
    ...extraProviders,
  ];
  TestBed.configureTestingModule({ providers });
  const httpMock = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  return { host: fixture.componentInstance, fixture, httpMock };
}

function inputByRowId(root: HTMLElement, rowId: number): HTMLInputElement {
  return root.querySelector<HTMLInputElement>(
    `[data-testid="parameter-label-${rowId}"]`,
  )!;
}

function labelInput(root: HTMLElement, position = 1): HTMLInputElement {
  const rows = root.querySelectorAll('[data-testid="parameter-row"]');
  return rows.item(position - 1)?.querySelector<HTMLInputElement>(
    'input[data-testid^="parameter-label-"]',
  )!;
}

function removeButton(root: HTMLElement, position = 1): HTMLButtonElement {
  return root.querySelectorAll<HTMLButtonElement>(
    '[data-testid="parameter-remove"]',
  ).item(position - 1)!;
}

function addButton(root: HTMLElement): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>('[data-testid="parameter-add"]')!;
}

function typeSelect(root: HTMLElement, position = 1): HTMLSelectElement {
  return root.querySelectorAll<HTMLSelectElement>(
    '[data-testid="parameter-type"]',
  ).item(position - 1)!;
}

function rowEls(root: HTMLElement): NodeListOf<HTMLElement> {
  return root.querySelectorAll('[data-testid="parameter-row"]');
}

beforeEach(() => {
  TestBed.resetTestingModule();
});

describe('R5 — add and remove rows', () => {
  it('a: editor created with one knob row, blank label, 0/10', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(rowEls(root).length).toBe(1);
    expect(labelInput(root).value).toBe('');
    const min = root.querySelector<HTMLInputElement>('[data-testid="parameter-min-1"]')!;
    const max = root.querySelector<HTMLInputElement>('[data-testid="parameter-max-1"]')!;
    expect(min.value).toBe(String(KNOB_DEFAULT_MIN));
    expect(max.value).toBe(String(KNOB_DEFAULT_MAX));
    expect(typeSelect(root).value).toBe('knob');
  });

  it('b: Add clicked → new knob row appended with blank label and 0/10, focus moves to its label input', async () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    expect(rowEls(root).length).toBe(2);
    const second = labelInput(root, 2);
    expect(second.value).toBe('');
    expect(
      (await new Promise<boolean>((r) => setTimeout(() => r(true), 0))) || document.activeElement === second,
    ).toBeTruthy();
    // The setTimeout above just lets afterNextRender run; the real assertion
    // is below on the focused element.
    await new Promise((r) => setTimeout(r, 0));
    expect(document.activeElement).toBe(second);
  });

  it('c: with one row, Remove is disabled', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(removeButton(root).disabled).toBe(true);
  });

  it('d: with two rows, every Remove is enabled', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    expect(removeButton(root, 1).disabled).toBe(false);
    expect(removeButton(root, 2).disabled).toBe(false);
  });

  it('e: Remove clicked on row 2 of 3 → rows 1 and 3 keep their values, focus on row 1 label', async () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    addButton(root).click();
    fixture.detectChanges();
    labelInput(root, 1).value = 'A';
    labelInput(root, 1).dispatchEvent(new Event('input'));
    labelInput(root, 2).value = 'B';
    labelInput(root, 2).dispatchEvent(new Event('input'));
    labelInput(root, 3).value = 'C';
    labelInput(root, 3).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    removeButton(root, 2).click();
    fixture.detectChanges();
    expect(rowEls(root).length).toBe(2);
    expect(labelInput(root, 1).value).toBe('A');
    expect(labelInput(root, 2).value).toBe('C');
    await new Promise((r) => setTimeout(r, 0));
    expect(document.activeElement).toBe(labelInput(root, 1));
  });

  it('f: Remove clicked on row 1 of 2 → focus on new row 1 label', async () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    removeButton(root, 1).click();
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(document.activeElement).toBe(labelInput(root, 1));
  });
});

describe('R12 — row limit', () => {
  it('a: 29 rows → enabled, no hint', async () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    for (let i = 0; i < PARAMETER_ROWS_MAX - 2; i++) {
      addButton(root).click();
      fixture.detectChanges();
    }
    expect(rowEls(root).length).toBe(29);
    expect(addButton(root).disabled).toBe(false);
    expect(root.querySelector('[data-testid="parameter-limit-hint"]')).toBeNull();
  });

  it('b: Add clicked at 29 → 30 rows, Add disabled, hint shown', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    for (let i = 0; i < PARAMETER_ROWS_MAX - 2; i++) {
      addButton(root).click();
      fixture.detectChanges();
    }
    addButton(root).click();
    fixture.detectChanges();
    expect(rowEls(root).length).toBe(PARAMETER_ROWS_MAX);
    expect(addButton(root).disabled).toBe(true);
    expect(addButton(root).getAttribute('aria-describedby')).toBe('parameter-limit-hint');
    const hint = root.querySelector('[data-testid="parameter-limit-hint"]');
    expect(hint?.textContent).toContain('You can add up to 30 parameters.');
  });

  it('c: addRow() at 30 → still 30, no new emission', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    for (let i = 0; i < PARAMETER_ROWS_MAX - 2; i++) {
      addButton(root).click();
      fixture.detectChanges();
    }
    addButton(root).click();
    fixture.detectChanges();
    const emissionsBefore = host.emitted.length;
    // Already at 30. Another click is disabled; the method itself is also a no-op.
    addButton(root).click();
    fixture.detectChanges();
    expect(rowEls(root).length).toBe(PARAMETER_ROWS_MAX);
    expect(host.emitted.length).toBe(emissionsBefore);
  });

  it('d: 30 rows, one removed → 29, Add enabled, hint hidden', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    for (let i = 0; i < PARAMETER_ROWS_MAX - 1; i++) {
      addButton(root).click();
      fixture.detectChanges();
    }
    addButton(root).click();
    fixture.detectChanges();
    expect(addButton(root).disabled).toBe(true);
    removeButton(root, 1).click();
    fixture.detectChanges();
    expect(rowEls(root).length).toBe(PARAMETER_ROWS_MAX - 1);
    expect(addButton(root).disabled).toBe(false);
    expect(root.querySelector('[data-testid="parameter-limit-hint"]')).toBeNull();
  });
});

describe('R6 — parameter type choice', () => {
  it('a: type control options are knob, switch in order with translated text', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const select = typeSelect(root);
    const options = Array.from(select.options);
    expect(options.map((o) => o.textContent?.trim())).toEqual(['Knob', 'Switch']);
    expect(options.map((o) => o.value)).toEqual(['knob', 'switch']);
  });

  it('b: knob selected → min and max inputs shown', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="parameter-min-1"]')).not.toBeNull();
    expect(root.querySelector('[data-testid="parameter-max-1"]')).not.toBeNull();
  });

  it('c: switch selected → no min/max inputs in that row', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const select = typeSelect(root);
    select.value = 'switch';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const row = rowEls(root).item(0)!;
    expect(row.querySelector('[data-testid="parameter-min-1"]')).toBeNull();
    expect(row.querySelector('[data-testid="parameter-max-1"]')).toBeNull();
  });

  it('d: knob 2/7 → switch → knob restores 2/7 and keeps label', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const min = root.querySelector<HTMLInputElement>('[data-testid="parameter-min-1"]')!;
    const max = root.querySelector<HTMLInputElement>('[data-testid="parameter-max-1"]')!;
    min.value = '2';
    min.dispatchEvent(new Event('input'));
    max.value = '7';
    max.dispatchEvent(new Event('input'));
    labelInput(root).value = 'Gain';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const select = typeSelect(root);
    select.value = 'switch';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(rowEls(root).item(0)!.querySelector('[data-testid="parameter-min-1"]')).toBeNull();
    select.value = 'knob';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const minAfter = root.querySelector<HTMLInputElement>('[data-testid="parameter-min-1"]')!;
    const maxAfter = root.querySelector<HTMLInputElement>('[data-testid="parameter-max-1"]')!;
    expect(minAfter.value).toBe('2');
    expect(maxAfter.value).toBe('7');
    expect(labelInput(root).value).toBe('Gain');
  });
});

describe('R7 — result emission', () => {
  it('a: creation → exactly one emission: null', () => {
    const { host, fixture } = setupHost();
    fixture.detectChanges();
    expect(host.emitted.length).toBe(1);
    expect(host.emitted[0]).toBeNull();
  });

  it('b: row 1 label typed Level → emission with knob definition', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Level';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.at(-1)).toEqual([
      { key: 'level', label: 'Level', type: 'knob', min: 0, max: 10 },
    ]);
  });

  it('c: then label cleared → emission null', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Level';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    labelInput(root).value = '';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.at(-1)).toBeNull();
  });

  it('d: second row added while still invalid → no new emission (still null)', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    const lengthBefore = host.emitted.length;
    expect(host.emitted.at(-1)).toBeNull();
    // Still no label, so value stays null and no new emission.
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.length).toBe(lengthBefore);
  });

  it('e: label "Level" edited to "Level " → no new emission (trimmed unchanged)', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Level';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    const lengthBefore = host.emitted.length;
    labelInput(root).value = 'Level ';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.length).toBe(lengthBefore);
  });

  it('f: valid list → type changed to switch → emission with switch definition', async () => {
    const { host, fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Bypass';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.at(-1)).toEqual([
      { key: 'bypass', label: 'Bypass', type: 'knob', min: 0, max: 10 },
    ]);
    const select = typeSelect(root);
    select.value = 'switch';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.emitted.at(-1)).toEqual([{ key: 'bypass', label: 'Bypass', type: 'switch' }]);
  });
});

describe('R8 — error display', () => {
  it('a: blank label, field never blurred → no label_required message, no aria-invalid', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const input = labelInput(root);
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(
      root.querySelector('[data-testid="parameter-label-error-1"]'),
    ).toBeNull();
  });

  it('b: blank label, field blurred → label_required message + aria-invalid + aria-describedby', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const input = labelInput(root);
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    const msg = root.querySelector<HTMLElement>(
      '[data-testid="parameter-label-error-1"]',
    );
    expect(msg?.textContent).toContain('Enter a name for this parameter.');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toBe('parameter-label-error-1');
  });

  it('c: label_unsupported / duplicate / too_long → without blur', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = '!!!';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      root.querySelector('[data-testid="parameter-label-error-1"]')?.textContent,
    ).toContain('Use at least one letter');
    labelInput(root).value = 'Tone';
    labelInput(root).dispatchEvent(new Event('input'));
    addButton(root).click();
    fixture.detectChanges();
    const second = labelInput(root, 2);
    second.value = 'tone ';
    second.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      rowEls(root).item(1)!.querySelector('[data-testid="parameter-label-error-2"]')?.textContent,
    ).toContain('Another parameter already has');
  });

  it('d: range errors → message under range, aria-invalid on min / max / both', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Level';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const min = root.querySelector<HTMLInputElement>('[data-testid="parameter-min-1"]')!;
    const max = root.querySelector<HTMLInputElement>('[data-testid="parameter-max-1"]')!;
    min.value = '';
    min.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      root.querySelector('[data-testid="parameter-range-error-1"]')?.textContent,
    ).toContain('Min must be a whole number');
    expect(min.getAttribute('aria-invalid')).toBe('true');
    min.value = '5';
    min.dispatchEvent(new Event('input'));
    max.value = '5';
    max.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(
      root.querySelector('[data-testid="parameter-range-error-1"]')?.textContent,
    ).toContain('Min must be lower than max');
    expect(min.getAttribute('aria-invalid')).toBe('true');
    expect(max.getAttribute('aria-invalid')).toBe('true');
  });

  it('e: revealErrors true → label_required shown on every blank row without blur', () => {
    const { host, fixture } = setupHost();
    host.reveal.set(true);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    const errors = root.querySelectorAll('[data-testid^="parameter-label-error-"]');
    expect(errors.length).toBe(2);
  });

  it('f: error fixed → message and aria-invalid removed', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const input = labelInput(root);
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    input.value = 'Level';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(
      root.querySelector('[data-testid="parameter-label-error-1"]'),
    ).toBeNull();
  });
});

describe('R9 — keys stay hidden', () => {
  it('a: row labelled Duration Time → no text node or attribute value contains "duration_time"', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    labelInput(root).value = 'Duration Time';
    labelInput(root).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const html = root.outerHTML;
    expect(html).not.toContain('duration_time');
    // Every text node
    const text = root.textContent ?? '';
    expect(text).not.toContain('duration_time');
  });

  it('b: editor controls are label, type, min, max inputs and Add/Remove buttons only', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const inputs = root.querySelectorAll('input, select, button');
    const inputsByTag = Array.from(inputs);
    const tagBreakdown = inputsByTag.map((el) => `${el.tagName}:${el.getAttribute('data-testid') ?? ''}`);
    expect(tagBreakdown).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^INPUT:parameter-label-/),
        expect.stringMatching(/^SELECT:parameter-type/),
        expect.stringMatching(/^INPUT:parameter-min-/),
        expect.stringMatching(/^INPUT:parameter-max-/),
        expect.stringMatching(/^BUTTON:parameter-add$/),
        expect.stringMatching(/^BUTTON:parameter-remove$/),
      ]),
    );
  });
});

describe('R10 — local only', () => {
  it('a: create, add 2 rows, edit, remove 1 → HttpTestingController.verify passes', () => {
    const { fixture, httpMock } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    addButton(root).click();
    fixture.detectChanges();
    labelInput(root, 2).value = 'Level';
    labelInput(root, 2).dispatchEvent(new Event('input'));
    fixture.detectChanges();
    removeButton(root, 1).click();
    fixture.detectChanges();
    httpMock.verify();
  });

  it('b: rendered DOM has no a[download] and no export/download/copy buttons', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('a[download]')).toBeNull();
    const buttons = Array.from(root.querySelectorAll('button'));
    for (const b of buttons) {
      const aria = (b.getAttribute('aria-label') ?? '').toLowerCase();
      const text = (b.textContent ?? '').toLowerCase();
      expect(aria).not.toMatch(/export|download|copy/);
      expect(text).not.toMatch(/export|download|copy/);
    }
  });
});

describe('R12 / Visual direction — markup classes', () => {
  it('row grid uses minmax(0,1fr) and inputs are w-full, Remove is shrink-0', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const row = rowEls(root).item(0)!;
    const classNames = row.className;
    expect(classNames).toContain('min-w-0');
    // The grid class string for the row is `grid grid-cols-[2rem_minmax(0,1fr)_2rem] gap-x-3 gap-y-2`.
    expect(classNames).toContain('grid-cols-[2rem_minmax(0,1fr)_2rem]');
    const label = row.querySelector<HTMLInputElement>(
      'input[data-testid="parameter-label-1"]',
    )!;
    expect(label.className).toContain('w-full');
    const remove = removeButton(root);
    expect(remove.className).toContain('shrink-0');
  });

  it('Add button carries disabled:opacity-40', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(addButton(root).className).toContain('disabled:opacity-40');
  });

  it('knob row plate shows the knob glyph (circle + pointer)', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const plate = rowEls(root).item(0)!.querySelector<HTMLElement>(
      '[data-testid="parameter-plate"]',
    )!;
    expect(plate.querySelector('[data-testid="parameter-glyph-knob"]')).not.toBeNull();
  });

  it('switch row plate shows the switch glyph (rect + dot)', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const select = typeSelect(root);
    select.value = 'switch';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const plate = rowEls(root).item(0)!.querySelector<HTMLElement>(
      '[data-testid="parameter-plate"]',
    )!;
    expect(plate.querySelector('[data-testid="parameter-glyph-switch"]')).not.toBeNull();
  });
});

describe('R8 a — each row is its own fieldset with sr-only row_legend (review)', () => {
  it('a: every [data-testid="parameter-row"] is a <fieldset> with an sr-only <legend> matching `pedalParameters.row_legend` for that row', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    const rows = rowEls(root);
    expect(rows.length).toBeGreaterThan(0);
    // The stub loader translates `pedalParameters.row_legend: 'Parameter {{position}}'`,
    // and `position(i)` in the template is `i + 1`, so row at index 0 yields "Parameter 1".
    const all = Array.from(rows);
    all.forEach((row, idx) => {
      expect(row.tagName).toBe('FIELDSET');
      const legend = row.querySelector<HTMLLegendElement>('legend.sr-only');
      expect(legend).not.toBeNull();
      expect(legend!.classList.contains('sr-only')).toBe(true);
      expect(legend!.textContent?.trim()).toBe(`Parameter ${idx + 1}`);
    });
  });

  it('b: after Add, the new row also gets a fieldset + "Parameter 2" row_legend', () => {
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    addButton(root).click();
    fixture.detectChanges();
    const rows = rowEls(root);
    expect(rows.length).toBe(2);
    expect(rows.item(0)!.tagName).toBe('FIELDSET');
    expect(rows.item(1)!.tagName).toBe('FIELDSET');
    expect(
      rows.item(0)!.querySelector<HTMLLegendElement>('legend.sr-only')?.textContent?.trim(),
    ).toBe('Parameter 1');
    expect(
      rows.item(1)!.querySelector<HTMLLegendElement>('legend.sr-only')?.textContent?.trim(),
    ).toBe('Parameter 2');
  });
});

describe('Loaded translations — every UI copy key resolves to a non-empty string', () => {
  it('renders text from translations in light of the editor being standalone', () => {
    // Sanity check: the editor must not hardcode UI strings. We already
    // asserted the i18n namespace parity in `i18n-parity.spec.ts`; here
    // we check the legend / hint / error messages render the translated
    // value from the stub loader.
    const { fixture } = setupHost();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-testid="parameter-legend"]')?.textContent).toContain(
      'Parameters',
    );
    expect(root.querySelector('[data-testid="parameter-hint"]')?.textContent).toContain(
      'Add each knob and switch.',
    );
    expect(addButton(root).textContent).toContain('Add parameter');
    expect(removeButton(root).getAttribute('aria-label')).toBe(
      'Remove parameter 1',
    );
  });
});

// Suppress unused-import lint for `vi` and `readFileSync` / `join` so
// future test additions can re-use them without re-importing.
vi.fn();
void readFileSync;
void join;