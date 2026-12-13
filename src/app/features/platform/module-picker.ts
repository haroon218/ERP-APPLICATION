import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { PICKABLE_MODULES } from './platform.api';

/** Checkboxes for the modules a company may use. Two-way `value` is the list of keys that are on. */
@Component({
  selector: 'erp-module-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <fieldset [disabled]="disabled()">
      <legend class="sr-only">{{ legend() }}</legend>
      <div class="grid">
        @for (k of keys; track k) {
          <label class="mod">
            <input type="checkbox" [checked]="value().includes(k)" (change)="toggle(k, $any($event.target).checked)" [attr.data-module]="k" />
            {{ 'platform.modules.' + k | transloco }}
          </label>
        }
      </div>
      <p class="muted always">{{ 'platform.modulesAlwaysOn' | transloco }}</p>
    </fieldset>
  `,
  styles: `
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
      min-inline-size: 0;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: var(--sp-2) var(--sp-4);
    }
    .mod {
      display: inline-flex;
      gap: var(--sp-2);
      align-items: center;
      min-block-size: 32px;
    }
    .always {
      margin: var(--sp-3) 0 0;
      font-size: 13px;
    }
  `,
})
export class ModulePickerComponent {
  readonly value = model<string[]>([]);
  readonly disabled = input(false);
  readonly legend = input('');
  protected readonly keys = PICKABLE_MODULES;

  protected toggle(key: string, on: boolean): void {
    this.value.update((v) => (on ? [...v.filter((k) => k !== key), key] : v.filter((k) => k !== key)));
  }
}
