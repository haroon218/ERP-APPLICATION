/**
 * The only file (with data-grid.ts) allowed to import PrimeNG (ADR-0002).
 * Feature code uses erp-select and erp-dialog and never sees the kit.
 */
import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Dialog } from 'primeng/dialog';
import { Select } from 'primeng/select';

let nextId = 0;

export interface SelectOption<V = string> {
  value: V;
  label: string;
}

/** Dropdown with two-way `value`. Options are `{ value, label }`. */
@Component({
  selector: 'erp-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Select, FormsModule],
  template: `
    <p-select
      [options]="options()"
      optionLabel="label"
      optionValue="value"
      [ngModel]="value()"
      (ngModelChange)="value.set($event); changed.emit($event)"
      [placeholder]="placeholder()"
      [disabled]="disabled()"
      [filter]="options().length > 8"
      [showClear]="clearable()"
      [inputId]="inputId()"
      [ariaLabel]="ariaLabel()"
      [invalid]="invalid()"
      appendTo="body"
      styleClass="erp-select"
      [size]="compact() ? 'small' : undefined"
    />
  `,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class SelectComponent<V = string> {
  readonly options = input.required<SelectOption<V>[]>();
  readonly value = model<V | null>(null);
  readonly placeholder = input('Select');
  readonly disabled = input(false);
  readonly invalid = input(false);
  readonly clearable = input(false);
  readonly compact = input(false);
  readonly ariaLabel = input('');
  readonly inputId = input(`erp-sel-${++nextId}`);
  readonly changed = output<V | null>();
}

/** Modal dialog with two-way `visible`. Esc closes; focus is trapped and restored. */
@Component({
  selector: 'erp-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Dialog],
  template: `
    <p-dialog
      [header]="title()"
      [visible]="visible()"
      (visibleChange)="visible.set($event)"
      [modal]="true"
      [dismissableMask]="true"
      [closeOnEscape]="true"
      [draggable]="false"
      [position]="side() ? sidePosition() : 'center'"
      [styleClass]="side() ? 'erp-side' : ''"
      [style]="{ width: width(), maxWidth: side() ? '100vw' : '95vw' }"
    >
      <ng-content />
      <ng-template #footer>
        <ng-content select="[dialog-footer]" />
      </ng-template>
    </p-dialog>
  `,
})
export class DialogComponent {
  readonly title = input('');
  readonly visible = model(false);
  readonly width = input('520px');
  /** Opens as a full-height panel at the end edge of the screen: record details, short edits. */
  readonly side = input(false);
  protected sidePosition(): 'left' | 'right' {
    return document.documentElement.dir === 'rtl' ? 'left' : 'right';
  }
}
