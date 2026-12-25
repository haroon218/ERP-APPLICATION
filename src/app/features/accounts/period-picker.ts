import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { InputComponent, SelectComponent } from '../../shared/ui';
import { today } from '../../shared/util/load';

const iso = (y: number, m: number, d: number): string => {
  const t = new Date(Date.UTC(y, m, d));
  return t.toISOString().slice(0, 10);
};

/** The ready-made ranges, as of a day: their first and last day. */
export function periodPresets(on: string): { value: string; label: string; from: string; to: string }[] {
  const [y, m] = on.split('-').map(Number);
  const q = Math.floor((m - 1) / 3) * 3;
  return [
    { value: 'today', label: 'Today', from: on, to: on },
    { value: 'month', label: 'This month', from: iso(y, m - 1, 1), to: on },
    { value: 'last_month', label: 'Last month', from: iso(y, m - 2, 1), to: iso(y, m - 1, 0) },
    { value: 'quarter', label: 'This quarter', from: iso(y, q, 1), to: on },
    { value: 'year', label: 'This year', from: iso(y, 0, 1), to: on },
    { value: 'last_year', label: 'Last year', from: iso(y - 1, 0, 1), to: iso(y - 1, 11, 31) },
  ];
}

/** Two dates and the usual ranges in one control: this month, last month, this quarter, this year. */
@Component({
  selector: 'erp-period-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [InputComponent, SelectComponent],
  template: `
    <erp-select [options]="options()" [value]="current()" (valueChange)="choose($event)" placeholder="Own dates" ariaLabel="Period" [compact]="compact()" />
    <erp-input type="date" [(value)]="from" ariaLabel="From date" [compact]="compact()" />
    <span class="to" aria-hidden="true">to</span>
    <erp-input type="date" [(value)]="to" ariaLabel="To date" [compact]="compact()" />
  `,
  styles: `
    :host {
      display: flex;
      align-items: center;
      gap: 8px;
      flex: 0 1 auto;
      min-width: 0;
    }
    erp-select {
      width: 140px;
    }
    erp-input {
      width: 142px;
    }
    .to {
      font-size: 13px;
      color: var(--text-muted);
    }
    @media (max-width: 560px) {
      :host {
        flex: 1 1 100%;
        flex-wrap: wrap;
      }
      erp-select {
        width: 100%;
      }
      erp-input {
        flex: 1 1 0;
        width: auto;
        min-width: 0;
      }
    }
  `,
})
export class PeriodPickerComponent {
  readonly from = model.required<string>();
  readonly to = model.required<string>();
  readonly compact = input(false);
  private readonly presets = periodPresets(today());
  protected readonly current = computed(() => this.presets.find((p) => p.from === this.from() && p.to === this.to())?.value ?? null);
  protected readonly options = computed(() => this.presets.map((p) => ({ value: p.value, label: p.label })));

  protected choose(v: string | null): void {
    const p = this.presets.find((x) => x.value === v);
    if (!p) return;
    this.from.set(p.from);
    this.to.set(p.to);
  }
}
