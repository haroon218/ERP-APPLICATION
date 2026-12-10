import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ProblemDetails } from '../../core/errors/problem';

/** Inline message for a failed save: title, detail and how to fix it. Renders nothing without a problem. */
@Component({
  selector: 'erp-problem-note',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (problem(); as p) {
      <div class="note note-danger" role="alert">
        <strong>{{ p.title }}</strong>
        @if (p.detail) {
          <span>{{ p.detail }}</span>
        }
        @if (p.fix) {
          <span>{{ p.fix }}</span>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class ProblemNoteComponent {
  readonly problem = input<ProblemDetails | null>(null);
}

/** Label/value pairs shown as a compact definition grid (document headers). */
@Component({
  selector: 'erp-facts',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl class="facts">
      @for (f of facts(); track f[0]) {
        <div>
          <dt>{{ f[0] }}</dt>
          <dd>{{ f[1] || '—' }}</dd>
        </div>
      }
    </dl>
  `,
  styles: `
    .facts {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: var(--sp-3) var(--sp-4);
      margin: 0;
    }
    dt {
      color: var(--text-muted);
      font-size: 12px;
    }
    dd {
      margin: 2px 0 0;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
  `,
})
export class FactsComponent {
  readonly facts = input.required<[string, string][]>();
}
