import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, CardComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState } from '../../shared/util/load';
import { KitchenStation, MenuCategory, MenuTile, PosApi } from '../../pos/pos.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blank = () => ({ id: '', name: '', sort: 0, is_active: true, category_ids: [] as string[], item_ids: [] as string[] });

/**
 * Settings → Kitchens (R4, ADR-0041): stations (Kitchen, Bar, Grill…) and what goes to each. A dish goes to its
 * item's station, else its category's, else the first station.
 */
@Component({
  selector: 'erp-kitchens-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, DialogComponent, IconComponent, DecimalInputComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, DataGridComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `.stack { display: grid; gap: var(--sp-4); }
     .check { margin-top: 0; }
     .picks { display: grid; grid-template-columns: 1fr 1fr; gap: 2px var(--sp-4); margin-top: var(--sp-2); }
     .picks label { display: flex; gap: var(--sp-2); align-items: center; min-height: 34px; }
     h3 { margin: var(--sp-5) 0 var(--sp-2); font-size: 14px; }`,
  ],
  template: `
    <erp-page-header [title]="'settings.kitchens.title' | transloco" [subtitle]="'settings.kitchens.subtitle' | transloco">
      <button erp-button variant="primary" type="button" (click)="add()"><erp-icon name="plus" [size]="16" /> {{ 'settings.kitchens.add' | transloco }}</button>
    </erp-page-header>
      <erp-card [flush]="true">
        <erp-data-grid
          [columns]="columns()"
          [rows]="list.data() ?? []"
          [loading]="list.loading()"
          [error]="list.error()"
          [emptyTitle]="'settings.kitchens.empty' | transloco"
          (retry)="load()"
          (rowClick)="edit($event)"
        />
      </erp-card>
      <erp-dialog [side]="true" width="520px" [(visible)]="open" [title]="(v().id ? 'settings.kitchens.edit' : 'settings.kitchens.add') | transloco">
        <div class="stack">
          <erp-form-field [label]="'settings.kitchens.name' | transloco" [required]="true" [hint]="'settings.kitchens.nameHint' | transloco">
            <erp-input [value]="v().name" (valueChange)="set('name', $event)" [ariaLabel]="'settings.kitchens.name' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.kitchens.sort' | transloco" [hint]="'settings.kitchens.sortHint' | transloco">
            <erp-decimal-input [precision]="0" [value]="'' + v().sort" (valueChange)="set('sort', +$event || 0)" [ariaLabel]="'settings.kitchens.sort' | transloco" />
          </erp-form-field>
          <label class="check">
            <input type="checkbox" [checked]="v().is_active" (change)="set('is_active', $any($event.target).checked)" />
            {{ 'settings.kitchens.active' | transloco }}
          </label>
        </div>
        <h3>{{ 'settings.kitchens.categories' | transloco }}</h3>
        <div class="picks">
          @for (c of categories(); track c.id) {
            <label><input type="checkbox" [checked]="v().category_ids.includes(c.id)" (change)="toggle('category_ids', c.id)" /> {{ c.name }}</label>
          } @empty {
            <span class="muted">{{ 'settings.kitchens.noCategories' | transloco }}</span>
          }
        </div>
        <h3>{{ 'settings.kitchens.items' | transloco }}</h3>
        <input class="erp-control" type="search" [placeholder]="'settings.kitchens.findItem' | transloco" [value]="q()" (input)="q.set($any($event.target).value)" [attr.aria-label]="'settings.kitchens.findItem' | transloco" />
        <div class="picks">
          @for (i of shownItems(); track i.id) {
            <label><input type="checkbox" [checked]="v().item_ids.includes(i.id)" (change)="toggle('item_ids', i.id)" /> {{ i.name }}</label>
          }
        </div>
        <erp-problem-note [problem]="saveError()" />
        <ng-container dialog-footer>
          <button erp-button type="button" (click)="open.set(false)">{{ 'common.cancel' | transloco }}</button>
          <button erp-button variant="primary" type="button" [disabled]="saving() || !v().name.trim()" (click)="save()">{{ 'common.save' | transloco }}</button>
        </ng-container>
      </erp-dialog>
  `,
})
export class KitchensPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly open = signal(false);
  protected readonly list = loadState<KitchenStation[]>();
  protected readonly v = signal(blank());
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly categories = signal<MenuCategory[]>([]);
  protected readonly items = signal<MenuTile[]>([]);
  protected readonly q = signal('');
  protected readonly shownItems = computed(() => {
    const q = this.q().trim().toLowerCase();
    const picked = new Set(this.v().item_ids);
    return this.items().filter((i) => picked.has(i.id) || (q && (i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)))).slice(0, 60);
  });

  protected readonly columns = computed<GridColumn<KitchenStation>[]>(() => {
    const t = this.t();
    const cat = new Map(this.categories().map((c) => [c.id, c.name]));
    return [
      { field: 'name', header: t('settings.kitchens.name') },
      { field: 'sort', header: t('settings.kitchens.sort'), width: '100px' },
      { field: 'category_ids', header: t('settings.kitchens.categories'), format: (s) => s.category_ids.map((id) => cat.get(id) ?? '?').join(', ') || '—' },
      { field: 'item_ids', header: t('settings.kitchens.items'), width: '120px', format: (s) => String(s.item_ids.length) },
      {
        field: 'is_active',
        header: t('settings.field.status'),
        width: '120px',
        type: 'badge',
        format: (s) => t(s.is_active ? 'settings.registers.active' : 'settings.registers.inactive'),
        tone: (s) => (s.is_active ? 'success' : 'neutral'),
      },
    ];
  });

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.list.run(this.api.stations());
    void firstValueFrom(this.api.categories()).then((c) => this.categories.set(c), () => this.categories.set([]));
    void firstValueFrom(this.api.menuTiles()).then((i) => this.items.set(i), () => this.items.set([]));
  }

  protected set<K extends keyof ReturnType<typeof blank>>(key: K, value: ReturnType<typeof blank>[K]): void {
    this.v.update((v) => ({ ...v, [key]: value }));
  }

  protected toggle(key: 'category_ids' | 'item_ids', id: string): void {
    this.v.update((v) => ({ ...v, [key]: v[key].includes(id) ? v[key].filter((x) => x !== id) : [...v[key], id] }));
  }

  protected add(): void {
    this.saveError.set(null);
    this.q.set('');
    this.v.set({ ...blank(), sort: (this.list.data()?.length ?? 0) + 1 });
    this.open.set(true);
  }

  protected edit(s: KitchenStation): void {
    this.q.set('');
    this.open.set(true);
    this.saveError.set(null);
    this.v.set({ id: s.id, name: s.name, sort: s.sort, is_active: s.is_active, category_ids: [...s.category_ids], item_ids: [...s.item_ids] });
  }

  protected save(): void {
    const { id, ...body } = this.v();
    if (this.saving() || !body.name.trim()) return;
    this.saving.set(true);
    this.saveError.set(null);
    this.api.saveStation(id || null, { ...body, name: body.name.trim() }).subscribe({
      next: (s) => {
        this.toast.success(this.t()('settings.kitchens.saved', { name: s.name }));
        this.open.set(false);
        this.saving.set(false);
        this.load();
      },
      error: (e: unknown) => {
        this.saveError.set(toProblem(e));
        this.saving.set(false);
      },
    });
  }
}
