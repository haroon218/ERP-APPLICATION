import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { IconComponent } from '../../shared/ui';

/** Shown above an empty form after a document was saved: its number and what can be done with it next. */
@Component({
  selector: 'erp-saved-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <div class="bar" role="status">
      <erp-icon name="check" [size]="18" />
      <div class="text">
        <strong>{{ title() }}</strong>
        @if (detail()) {<span>{{ detail() }}</span>}
      </div>
      <div class="acts"><ng-content /></div>
      <button type="button" class="x" [attr.aria-label]="closeLabel()" (click)="closed.emit()"><erp-icon name="x" [size]="16" /></button>
    </div>
  `,
  styles: `
    .bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--sp-3);
      margin-bottom: var(--sp-4);
      padding: var(--sp-3) var(--sp-4);
      border: 1px solid var(--success);
      border-radius: var(--r-md);
      background: var(--success-bg);
    }
    erp-icon {
      color: var(--success);
    }
    .text {
      flex: 1 1 220px;
      display: grid;
      gap: 2px;
    }
    .acts {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
    }
    .x {
      display: grid;
      place-items: center;
      width: 36px;
      height: 36px;
      border: 0;
      background: none;
      cursor: pointer;
    }
    .x erp-icon {
      color: var(--text-muted);
    }
  `,
})
export class SavedBarComponent {
  readonly title = input.required<string>();
  readonly detail = input('');
  readonly closeLabel = input('Close');
  readonly closed = output<void>();
}
