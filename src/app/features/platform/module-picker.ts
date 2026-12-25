import { ChangeDetectionStrategy, Component, input, model, output } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { switchModule } from '../../core/auth/modules';
import { PICKABLE_MODULES } from './platform.api';

/**
 * The modules a company may use, as switches with what each one brings. Two-way `value` is the list
 * of keys that are on; `flipped` tells which one was just switched, for screens that save at once.
 */
@Component({
  selector: 'erp-module-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <fieldset [disabled]="disabled()">
      <legend class="sr-only">{{ legend() }}</legend>
      <div class="grid">
        @for (k of keys; track k) {
          @let open = !allowed() || allowed()!.includes(k);
          <label class="mod" [class.on]="value().includes(k)" [class.closed]="!open">
            <input
              type="checkbox"
              role="switch"
              #box
              [checked]="value().includes(k)"
              [disabled]="!open && !value().includes(k)"
              (change)="toggle(k, box.checked)"
              [attr.data-module]="k"
            />
            <span class="track" aria-hidden="true"></span>
            <span>
              <b>{{ 'platform.modules.' + k | transloco }}</b>
              <small>{{ (open ? 'platform.moduleHint.' + k : 'platform.notInPlan') | transloco }}</small>
            </span>
          </label>
        }
      </div>
      <p class="always">{{ 'platform.modulesAlwaysOn' | transloco }}</p>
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
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr));
      gap: 1px;
      overflow: hidden;
      border-block: 1px solid var(--border);
    }
    .mod {
      display: flex;
      gap: 12px;
      padding: 12px 16px;
      box-shadow: 0 0 0 1px var(--border);
      background: var(--surface);
      cursor: pointer;
    }
    .mod:hover {
      background: var(--sunk);
    }
    .closed {
      cursor: not-allowed;
    }
    input {
      position: absolute;
      opacity: 0;
      width: 34px;
      height: 20px;
    }
    .track {
      position: relative;
      flex: none;
      width: 34px;
      height: 20px;
      border-radius: 10px;
      background: var(--border-strong);
      transition: background var(--dur) var(--ease);
    }
    .track::after {
      content: '';
      position: absolute;
      inset-block-start: 2px;
      inset-inline-start: 2px;
      width: 16px;
      height: 16px;
      border-radius: 50%;
      background: #fff;
      box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
      transition: inset-inline-start var(--dur) var(--ease);
    }
    input:checked + .track {
      background: var(--brand-500);
    }
    input:checked + .track::after {
      inset-inline-start: 16px;
    }
    input:disabled + .track {
      opacity: 0.55;
    }
    input:focus-visible + .track {
      outline: 2px solid var(--focus);
      outline-offset: 2px;
    }
    b {
      display: block;
      font-weight: 550;
      color: var(--text-muted);
    }
    .on b {
      color: var(--text);
    }
    small {
      display: block;
      font-size: 12.5px;
      line-height: 17px;
      color: var(--text-disabled);
    }
    .always {
      margin: 0;
      padding: 10px 16px;
      font-size: 12.5px;
      color: var(--text-muted);
    }
  `,
})
export class ModulePickerComponent {
  readonly value = model<string[]>([]);
  readonly disabled = input(false);
  readonly legend = input('');
  /** The modules the account's plan allows; null = all. */
  readonly allowed = input<readonly string[] | null>(null);
  readonly flipped = output<{ key: string; on: boolean }>();
  protected readonly keys = PICKABLE_MODULES;

  protected toggle(key: string, on: boolean): void {
    this.value.update((v) => switchModule(v, key, on));
    this.flipped.emit({ key, on });
  }
}
