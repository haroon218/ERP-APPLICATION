import { ChangeDetectionStrategy, Component, computed, input, model, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { IconComponent, IconName, InputComponent } from '../../shared/ui';
import { CUSTOM_TYPE, IndustryTemplate } from './platform.api';

const ICONS: Record<string, IconName> = {
  retail: 'store', pharmacy: 'shield', apparel: 'tag', electronics: 'phone', hardware: 'wrench', auto_workshop: 'gear', furniture: 'home', beauty: 'star', books: 'book', agri: 'sun',
  restaurant: 'pot', bakery: 'coffee', fresh_food: 'scale',
  wholesale: 'truck', fmcg: 'box', pharma_distribution: 'pallet', import_trading: 'globe',
  manufacturing: 'factory', process_manufacturing: 'flow', garments: 'cols', printing: 'print',
  construction: 'building', salon: 'user', services: 'users', office: 'form',
};
const GROUPS = ['shops', 'food', 'trade', 'making', 'services'];

/** The kinds of business the operator can open with one click, by group, with search; the last tile starts empty. */
@Component({
  selector: 'erp-business-type-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, IconComponent, InputComponent],
  template: `
    <erp-input class="find" [value]="q()" (valueChange)="q.set($event)" [placeholder]="'platform.type.search' | transloco" [ariaLabel]="'platform.type.search' | transloco" />
    <div role="radiogroup" [attr.aria-label]="'platform.type.label' | transloco">
      @for (g of groups(); track g.id) {
        <h3>{{ 'platform.type.group.' + g.id | transloco }}</h3>
        <div class="grid">
          @for (x of g.types; track x.code) {
            <button type="button" role="radio" [attr.data-type]="x.code" [attr.aria-checked]="value() === x.code" (click)="value.set(x.code)">
              <erp-icon [name]="icon(x.code)" [size]="20" />
              <span><b>{{ x.name }}</b><small>{{ x.description }}</small></span>
            </button>
          }
        </div>
      } @empty {
        <p class="none">{{ 'platform.type.none' | transloco }}</p>
      }
      <div class="grid own">
        <button type="button" role="radio" [attr.data-type]="custom" [attr.aria-checked]="value() === custom" (click)="value.set(custom)">
          <erp-icon name="grid" [size]="20" />
          <span><b>{{ 'platform.type.custom' | transloco }}</b><small>{{ 'platform.type.customHint' | transloco }}</small></span>
        </button>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .find {
      display: block;
      max-width: 360px;
    }
    h3 {
      margin: var(--sp-4) 0 var(--sp-2);
      font-size: 13px;
      font-weight: 600;
      color: var(--text-muted);
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 230px), 1fr));
      gap: var(--sp-2);
    }
    .own {
      margin-block-start: var(--sp-4);
    }
    button {
      display: flex;
      gap: 10px;
      padding: 12px;
      text-align: start;
      font: inherit;
      color: var(--text);
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      cursor: pointer;
    }
    button:hover {
      border-color: var(--border-strong);
      background: var(--sunk);
    }
    button:focus-visible {
      outline: 2px solid var(--focus);
      outline-offset: 2px;
    }
    button[aria-checked='true'] {
      border-color: var(--brand-500);
      box-shadow: inset 0 0 0 1px var(--brand-500);
      background: var(--brand-50);
    }
    erp-icon {
      flex: none;
      color: var(--brand-500);
    }
    b {
      display: block;
      font-weight: 600;
    }
    small {
      display: block;
      margin-block-start: 2px;
      font-size: 12.5px;
      line-height: 17px;
      color: var(--text-muted);
    }
    .none {
      margin: var(--sp-4) 0 0;
      color: var(--text-muted);
    }
  `,
})
export class BusinessTypePickerComponent {
  readonly types = input<IndustryTemplate[]>([]);
  /** The chosen type's code, CUSTOM_TYPE, or empty while nothing is chosen. */
  readonly value = model('');
  protected readonly custom = CUSTOM_TYPE;
  protected readonly q = signal('');

  protected readonly groups = computed(() => {
    const q = this.q().trim().toLowerCase();
    const list = this.types().filter((x) => !q || `${x.name} ${x.description}`.toLowerCase().includes(q));
    const of = (x: IndustryTemplate): string => (GROUPS.includes(x.group ?? '') ? x.group! : 'services');
    return GROUPS.map((id) => ({ id, types: list.filter((x) => of(x) === id) })).filter((g) => g.types.length);
  });

  protected icon(code: string): IconName {
    return ICONS[code] ?? 'building';
  }
}
