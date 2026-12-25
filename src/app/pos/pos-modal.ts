import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { IconComponent } from '../shared/ui/icon';

/** A register dialog: no PrimeNG, 48 px targets. Escape is handled by the page's shortcuts. */
@Component({
  selector: 'pos-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, IconComponent],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <section class="modal" role="dialog" aria-modal="true" [attr.aria-label]="heading()" [style.inline-size]="width()">
      <header>
        <h2>{{ heading() }}</h2>
        <button type="button" class="x" (click)="closed.emit()" [attr.aria-label]="'pos.close' | transloco"><erp-icon name="x" /></button>
      </header>
      <div class="body"><ng-content /></div>
    </section>
  `,
  styles: `
    .scrim {
      position: fixed;
      inset: 0;
      background: rgb(10 18 38 / 0.5);
      z-index: 50;
    }
    .modal {
      position: fixed;
      inset-block-start: 6vh;
      inset-inline: 0;
      margin-inline: auto;
      max-inline-size: 94vw;
      max-block-size: 88vh;
      overflow: auto;
      background: var(--surface);
      color: var(--text);
      border-radius: var(--r-lg);
      box-shadow: var(--shadow-3);
      z-index: 51;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-block: 6px;
      padding-inline: 20px 6px;
      border-block-end: 1px solid var(--border);
      position: sticky;
      inset-block-start: 0;
      background: var(--surface);
    }
    h2 {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
    }
    .x {
      inline-size: 48px;
      block-size: 48px;
      border: 0;
      background: transparent;
      color: var(--text);
      display: grid;
      place-items: center;
      cursor: pointer;
    }
    .body {
      padding: 16px 20px 20px;
    }
  `,
})
export class PosModalComponent {
  readonly heading = input.required<string>();
  readonly width = input('560px');
  readonly closed = output<void>();
}
