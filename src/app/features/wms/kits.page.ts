import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { catchError, forkJoin, map, of, switchMap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  FormFieldComponent,
  IconComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { dec, toQtyString } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { Tone } from '../../shared/ui/basics';
import { submitState } from '../../shared/util/submit';
import { BomLine, RecipeApi } from '../items/recipe.api';
import { Bin, Kit, WmsApi, WmsItems, WmsWarehouse } from './wms.api';

export const KIT_STATUS: Record<string, { label: string; tone: Tone }> = {
  picking: { label: 'Picking parts', tone: 'info' },
  done: { label: 'Assembled', tone: 'success' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** The parts for so many kits: the recipe says what one `output` batch takes. */
export function kitParts(lines: Pick<BomLine, 'item_id' | 'qty'>[], output: string, qty: string): { item_id: string; qty: string }[] {
  const out = dec(output || '1');
  const per = out.gt(0) ? out : dec(1);
  const sums = new Map<string, ReturnType<typeof dec>>();
  for (const l of lines) sums.set(l.item_id, (sums.get(l.item_id) ?? dec(0)).plus(dec(l.qty).times(dec(qty || '0')).div(per)));
  return [...sums].filter(([, q]) => q.gt(0)).map(([item_id, q]) => ({ item_id, qty: toQtyString(q) }));
}

/** Kits: pick the parts of a gift box or bundle, then assemble it at the staging bin. */
@Component({
  selector: 'erp-kits-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    FormFieldComponent,
    IconComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    DataGridComponent,
  ],
  template: `
    <erp-page-header title="Kits" subtitle="Pick the parts of a kit, then put it together">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <button erp-button variant="primary" type="button" data-new-kit [disabled]="!wh.id()" (click)="openNew()"><erp-icon name="plus" [size]="16" />New kit</button>
    </erp-page-header>
    <erp-card [flush]="true">
      <erp-data-grid
        [columns]="columns()"
        [rows]="list.data() ?? []"
        [loading]="list.loading()"
        [error]="list.error()"
        emptyTitle="No kits yet"
        emptyMessage="Choose an item that has a recipe. Its parts are picked to a staging bin and assembled there."
        (retry)="load()"
        (rowClick)="open($event)"
      />
    </erp-card>

    <erp-dialog [side]="true" width="480px" title="New kit" [(visible)]="newOpen">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Item to put together" [required]="true" [error]="submit.errors()['kit_item_id']" hint="It needs a recipe">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="item()" (selectedChange)="setItem($event)" placeholder="Type an item" ariaLabel="Kit item" />
        </erp-form-field>
        @if (recipe.loading()) {
          <span class="muted">Reading the recipe</span>
        } @else if (item() && recipe.error()) {
          <erp-problem-note [problem]="recipe.error()" />
        } @else if (item() && !recipe.data()) {
          <div class="note note-warning">{{ item()!.name }} has no recipe. <a [routerLink]="['/items', item()!.id]" [queryParams]="{ tab: 'recipe' }">Add its recipe</a></div>
        }
        <erp-form-field label="How many" [required]="true" [error]="submit.errors()['qty']"><erp-decimal-input [(value)]="qty" [precision]="6" ariaLabel="How many kits" /></erp-form-field>
        <erp-form-field label="Bring the parts to" hint="The staging bin where the kit is put together">
          <erp-select [options]="stagingOptions()" [(value)]="staging" [clearable]="true" placeholder="No bin" ariaLabel="Staging bin" />
        </erp-form-field>
        @if (parts().length) {
          <div>
            <b>Parts to pick</b>
            <ul class="rows pairs" data-kit-parts>
              @for (p of parts(); track p.item_id) {<li><span>{{ partName(p.item_id) }}</span><b class="num">{{ p.qty | qty }}</b></li>}
            </ul>
          </div>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="newOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-kit [loading]="submit.saving()" [disabled]="!parts().length" (click)="save()">Pick the parts</button>
      </div>
    </erp-dialog>
  `,
})
export class KitsPage {
  private readonly api = inject(WmsApi);
  private readonly recipes = inject(RecipeApi);
  private readonly router = inject(Router);
  private readonly items = inject(WmsItems);
  protected readonly lookups = inject(LookupApi);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  protected readonly list = loadState<Kit[]>();
  protected readonly columns = computed<GridColumn<Kit>[]>(() => {
    const items = this.items.byId();
    return [
      { field: 'doc_no', header: 'Kit', width: '150px' },
      { field: 'kit_item_id', header: 'Item', format: (r) => items[r.kit_item_id]?.name ?? '' },
      { field: 'qty', header: 'Quantity', type: 'qty', width: '130px' },
      { field: 'assembly_doc_no', header: 'Assembly', width: '160px' },
      { field: 'status', header: 'Status', type: 'badge', width: '150px', format: (r) => KIT_STATUS[r.status]?.label ?? r.status, tone: (r) => KIT_STATUS[r.status]?.tone ?? 'neutral' },
    ];
  });

  private readonly bins = signal<Bin[]>([]);
  protected readonly stagingOptions = computed(() => this.bins().filter((b) => b.bin_type === 'staging' && !b.frozen).map((b) => ({ value: b.id, label: b.code })));
  protected readonly newOpen = signal(false);
  protected readonly item = signal<ItemRef | null>(null);
  protected readonly qty = signal('1');
  protected readonly staging = signal<string | null>(null);
  protected readonly recipe = loadState<{ lines: BomLine[]; output: string } | null>();
  protected readonly parts = computed(() => {
    const r = this.recipe.data();
    return r && this.item() ? kitParts(r.lines, r.output, this.qty()) : [];
  });
  protected readonly submit = submitState();

  constructor() {
    this.wh.load();
    effect(() => {
      const id = this.wh.id();
      if (!id) return;
      this.load();
      this.api.bins(id).subscribe({ next: (b) => this.bins.set(b), error: () => this.bins.set([]) });
    });
  }

  protected load(): void {
    const wh = this.wh.id();
    if (wh) this.list.run(this.api.recentKits(wh), (kits) => this.items.need(kits.map((k) => k.kit_item_id)));
  }

  protected partName(id: string): string {
    return this.recipe.data()?.lines.find((l) => l.item_id === id)?.item_name ?? '';
  }

  protected openNew(): void {
    this.submit.reset();
    this.item.set(null);
    this.recipe.set(null);
    this.qty.set('1');
    this.staging.set(this.stagingOptions()[0]?.value ?? null);
    this.newOpen.set(true);
  }

  protected setItem(item: ItemRef | null): void {
    this.item.set(item);
    this.recipe.set(null);
    if (!item) return;
    // Parts that are not stocked (a service line) are not picked.
    this.recipe.run(
      this.recipes.current(item.id).pipe(
        switchMap((bom) => {
          const lines = bom?.lines ?? [];
          if (!bom || !lines.length) return of(null);
          return forkJoin(lines.map((l) => this.lookups.item(l.item_id).pipe(catchError(() => of(null))))).pipe(
            map((refs) => ({ output: bom.output_qty, lines: lines.filter((_, i) => refs[i]?.item_type !== 'service') })),
          );
        }),
      ),
    );
  }

  protected save(): void {
    const wh = this.wh.id();
    const item = this.item();
    if (!wh) return;
    const errors: Record<string, string> = {};
    if (!item) errors['kit_item_id'] = 'Choose the item.';
    if (!dec(this.qty() || '0').gt(0)) errors['qty'] = 'Enter how many.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      (key) => this.api.createKit({ warehouse_id: wh, kit_item_id: item!.id, qty: toQtyString(this.qty()), staging_bin_id: this.staging() ?? undefined, components: this.parts() }, key),
      (res) => void this.router.navigate(['/warehouse/kits', res.kit.id]),
    );
  }

  protected open(k: Kit): void {
    void this.router.navigate(['/warehouse/kits', k.id]);
  }
}
