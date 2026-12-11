import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';

/** A register dialog: no PrimeNG, 48 px targets. Escape is handled by the page's shortcuts. */
@Component({
  selector: 'pos-modal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <section class="modal" role="dialog" aria-modal="true" [attr.aria-label]="heading()" [style.inline-size]="width()">
      <header>
        <h2>{{ heading() }}</h2>
        <button type="button" class="x" (click)="closed.emit()" [attr.aria-label]="'pos.close' | transloco">×</button>
      </header>
      <div class="body"><ng-content /></div>
    </section>
  `,
  styles: `
    .scrim {
      position: fixed;
      inset: 0;
      background: rgb(0 0 0 / 0.45);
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
      box-shadow: 0 12px 40px rgb(0 0 0 / 0.3);
      z-index: 51;
    }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: var(--sp-3) var(--sp-4);
      border-block-end: 1px solid var(--border);
      position: sticky;
      inset-block-start: 0;
      background: var(--surface);
    }
    h2 {
      margin: 0;
      font-size: 18px;
    }
    .x {
      inline-size: 48px;
      block-size: 48px;
      border: 0;
      background: transparent;
      color: var(--text);
      font-size: 28px;
      cursor: pointer;
    }
    .body {
      padding: var(--sp-4);
    }
  `,
})
export class PosModalComponent {
  readonly heading = input.required<string>();
  readonly width = input('560px');
  readonly closed = output<void>();
}
