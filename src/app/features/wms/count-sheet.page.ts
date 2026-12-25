import { ChangeDetectionStrategy, Component, computed, effect, inject, input, linkedSignal, signal } from '@angular/core';
import { Observable, concatMap, from, tap } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { ItemRef, LookupApi, itemDetail, itemLabel } from '../../shared/data/lookup.api';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatMoney, formatQty, sub, toFixed, toQtyString } from '../../shared/util/decimal';
import { trimZeros } from '../../shared/util/doc-lines';
import { loadState, today } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { submitState } from '../../shared/util/submit';
import { Tone } from '../../shared/ui/basics';
import { CountPosting, CountRow, CountSheetLine, WmsApi } from './wms.api';

/** Counted − system for a sheet line; empty when either is unknown (blind or not counted). */
export function countVariance(l: Pick<CountSheetLine, 'system_qty' | 'counted_qty'>): string {
  if (l.system_qty === null || l.counted_qty === null || l.system_qty === undefined || l.counted_qty === undefined) return '';
  return trimZeros(toFixed(sub(l.counted_qty, l.system_qty), 6));
}

type CountAction = 'start' | 'post' | 'cancel';
type Show = 'all' | 'open' | 'recount' | 'diff';

interface SheetRow {
  line: CountSheetLine;
  qty: string;
  qty2: string;
}

/** A row whose typed figure is not saved yet. A second count is saved even when it is the same figure. */
export function rowChanged(r: { line: Pick<CountSheetLine, 'counted_qty' | 'status'>; qty: string }): boolean {
  if (r.qty === '' || r.line.status === 'final') return false;
  if (r.line.status === 'recount') return true;
  return r.line.counted_qty === null || r.line.counted_qty === undefined || !dec(r.qty).eq(dec(r.line.counted_qty));
}

/** One count sheet: enter what was found on each shelf, then post the differences. */
@Component({
  selector: 'erp-wms-count-sheet-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    QtyPipe,
    AutocompleteComponent,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header [title]="number() || 'Count sheet'" [subtitle]="kindText()" back="/warehouse/counts" backLabel="Stock counts">
      @if (status()) {<erp-badge header-badge [tone]="tone(status())">{{ statusText() }}</erp-badge>}
      @if (canCancel && live()) {<button erp-button variant="ghost" type="button" data-cancel-count [loading]="busy() === 'cancel'" (click)="ask('cancel')">Cancel count</button>}
      @if (canEdit && status() === 'draft') {<button erp-button variant="primary" type="button" data-start-count [loading]="busy() === 'start'" (click)="act('start')">Start counting</button>}
      @if (canEdit && live() && changed().length) {<button erp-button variant="primary" type="button" data-save-all [loading]="savingAll()" (click)="saveAll()">Save {{ changed().length }} line(s)</button>}
      @if (canPost && live() && status() !== 'draft' && !openLines() && !changed().length) {<button erp-button variant="primary" type="button" data-post-count [loading]="busy() === 'post'" (click)="ask('post')">Post differences</button>}
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="actionError()" />
      @if (posting(); as p) {<erp-card title="Posted"><erp-facts [facts]="postFacts(p)" /></erp-card>}
      @if (rows().length) {
        <div class="kpis flat">
          <div [class.good]="counted() === rows().length"><b>{{ counted() }} of {{ rows().length }}</b><span>Lines counted</span></div>
          <div [class.warn]="recounts() > 0"><b>{{ recounts() }}</b><span>To count again</span></div>
          <div [class.warn]="diffs() > 0"><b>{{ blind() ? 'Hidden' : diffs() }}</b><span>Lines with a difference</span></div>
        </div>
      }
      <erp-card [flush]="true">
        @if (sheet.error(); as err) {
          <erp-error-state [problem]="err" (retry)="load()" />
        } @else if (sheet.loading() && !sheet.data()) {
          <div class="pad"><erp-skeleton [lines]="6" height="24px" /></div>
        } @else if (!rows().length) {
          <erp-empty-state title="Nothing on this sheet" message="The selection had no stock to count." />
        } @else {
          <div class="toolbar">
            <erp-input class="search" type="search" [(value)]="q" placeholder="Bin, item or lot" ariaLabel="Search the sheet" />
            <erp-select class="filter" [options]="shows" [(value)]="show" ariaLabel="Lines to show" />
            @if (canEdit && live() && status() !== 'draft') {<button class="end" erp-button size="sm" type="button" data-found (click)="openFound()">Found something else</button>}
          </div>
          @if (canPost && live() && status() !== 'draft' && openLines()) {<div class="note note-info in">{{ openLines() }} line(s) still have to be counted before the differences can be posted.</div>}
          @if (status() === 'draft' && canEdit) {<div class="note note-info in">Start counting first. The system then fixes its own figures for this sheet.</div>}
          <div class="scroll">
            <table class="erp-table" data-sheet>
              <thead>
                <tr><th>Bin</th><th>Item</th>@if (!blind()) {<th class="num">System</th>}<th class="num">Counted</th>@if (!blind()) {<th class="num">Difference</th>}<th>Status</th></tr>
              </thead>
              <tbody>
                @for (r of shown(); track r.line.line_id) {
                  <tr>
                    <td><b>{{ r.line.bin_code || 'No bin' }}</b></td>
                    <td>{{ r.line.item_name }} <span class="muted">{{ r.line.item_code }}{{ r.line.lot_no ? ' · lot ' + r.line.lot_no : '' }}</span></td>
                    @if (!blind()) {<td class="num">{{ r.line.system_qty | qty }}</td>}
                    <td class="num">
                      @if (canEdit && live() && status() !== 'draft' && r.line.status !== 'final') {
                        <erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty" (valueChange)="setQty(r.line.line_id, { qty: $event })" (enter)="save(r)" [ariaLabel]="'Counted ' + r.line.item_name" />
                        @if (dual(r.line)) {
                          <erp-decimal-input [compact]="true" [precision]="6" [value]="r.qty2" (valueChange)="setQty(r.line.line_id, { qty2: $event })" (enter)="save(r)" [ariaLabel]="'Second measure of ' + r.line.item_name" />
                        }
                      } @else {
                        {{ r.line.counted_qty | qty }}
                      }
                    </td>
                    @if (!blind()) {<td class="num" [class.neg]="variance(r.line).startsWith('-')">{{ variance(r.line) }}</td>}
                    <td>@if (saving() === r.line.line_id) {<span class="muted">Saving</span>} @else {<erp-badge [tone]="lineTone(r.line.status)">{{ lineText(r.line.status) }}</erp-badge>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="muted">No line matches.</td></tr>
                }
              </tbody>
            </table>
          </div>
        }
      </erp-card>
    </div>

    <erp-dialog [title]="confirm() === 'post' ? 'Post the differences?' : 'Cancel this count?'" [(visible)]="confirmOpen">
      @if (confirm() === 'post') {
        <div class="doc-stack">
          <p class="flat">Stock is corrected to what was counted, and gains and losses are booked. This cannot be undone.</p>
          <erp-form-field label="Post on"><erp-input type="date" [(value)]="postDate" ariaLabel="Post date" /></erp-form-field>
        </div>
      } @else {
        <p class="flat">Nothing is posted and frozen bins are released. The figures entered so far are not used.</p>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="confirmOpen.set(false)">Go back</button>
        <button erp-button data-confirm [variant]="confirm() === 'cancel' ? 'danger' : 'primary'" type="button" (click)="act(confirm()!)">{{ confirm() === 'post' ? 'Post' : 'Cancel count' }}</button>
      </div>
    </erp-dialog>

    <erp-dialog [side]="true" width="440px" title="Found something else" [(visible)]="foundOpen">
      <div class="doc-stack">
        <p class="muted flat">Goods on a shelf that this sheet does not list.</p>
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Bin"><erp-select [options]="binOptions()" [(value)]="foundBin" [clearable]="true" placeholder="No bin" ariaLabel="Bin" /></erp-form-field>
        <erp-form-field label="Item" [required]="true" [error]="submit.errors()['item_id']">
          <erp-autocomplete [search]="lookups.searchItems" [display]="itemLabel" [detail]="itemDetail" [selected]="foundItem()" (selectedChange)="setFound($event)" placeholder="Type an item" ariaLabel="Item" />
        </erp-form-field>
        @if (foundLots().length) {
          <erp-form-field label="Lot" [error]="submit.errors()['lot_id']"><erp-select [options]="foundLots()" [(value)]="foundLot" placeholder="Choose the lot" ariaLabel="Lot" /></erp-form-field>
        }
        <erp-form-field label="Quantity" [required]="true" [error]="submit.errors()['qty']"><erp-decimal-input [(value)]="foundQty" [precision]="6" ariaLabel="Quantity" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="foundOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-found [loading]="submit.saving()" (click)="saveFound()">Add to the sheet</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      padding: var(--sp-4);
    }
    .flat {
      margin: 0;
    }
    .in {
      margin: var(--sp-3) var(--sp-4);
    }
    .neg {
      color: var(--danger);
    }
  `,
})
export class WmsCountSheetPage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);

  readonly id = input.required<string>();
  /** The list passes these along, so they show before the count is found. */
  readonly doc_no = input<string>('');
  readonly status_in = input<string>('', { alias: 'status' });

  protected readonly canEdit = this.auth.can('wms.count.edit');
  protected readonly canPost = this.auth.can('wms.count.approve_variance');
  protected readonly canCancel = this.auth.can('wms.count.cancel');
  protected readonly tone = statusTone;
  protected readonly variance = countVariance;
  protected readonly lookups = inject(LookupApi);
  protected readonly itemLabel = itemLabel;
  protected readonly itemDetail = itemDetail;

  private readonly head = signal<CountRow | null>(null);
  protected readonly number = computed(() => this.head()?.doc_no ?? this.doc_no());
  protected readonly status = linkedSignal(() => this.head()?.status ?? this.status_in());
  protected readonly statusText = computed(() => statusLabel(this.status()));
  protected readonly live = computed(() => this.status() !== 'posted' && this.status() !== 'cancelled');
  protected readonly kindText = computed(() => (this.head() ? (this.head()!.kind === 'full' ? 'Full stock take' : 'Cycle count') : ''));
  protected readonly sheet = loadState<CountSheetLine[]>();
  protected readonly rows = signal<SheetRow[]>([]);
  protected readonly blind = computed(() => this.rows().length > 0 && this.rows().every((r) => r.line.system_qty === null || r.line.system_qty === undefined));
  protected readonly counted = computed(() => this.rows().filter((r) => r.line.counted_qty !== null && r.line.counted_qty !== undefined).length);
  protected readonly recounts = computed(() => this.rows().filter((r) => r.line.status === 'recount').length);
  /** Lines the server still wants counted: it refuses to post before that. */
  protected readonly openLines = computed(() => this.rows().filter((r) => r.line.status === 'pending' || r.line.status === 'recount').length);
  protected readonly diffs = computed(() => this.rows().filter((r) => !['', '0'].includes(countVariance(r.line))).length);
  protected readonly changed = computed(() => this.rows().filter(rowChanged));
  protected readonly q = signal('');
  protected readonly show = signal<Show | null>('all');
  protected readonly shows: { value: Show; label: string }[] = [
    { value: 'all', label: 'All lines' },
    { value: 'open', label: 'Not counted yet' },
    { value: 'recount', label: 'To count again' },
    { value: 'diff', label: 'With a difference' },
  ];
  protected readonly shown = computed(() => {
    const q = this.q().trim().toLowerCase();
    const show = this.show();
    return this.rows().filter((r) => {
      const l = r.line;
      if (q && !`${l.bin_code} ${l.item_name} ${l.item_code} ${l.lot_no}`.toLowerCase().includes(q)) return false;
      if (show === 'open') return l.counted_qty === null || l.counted_qty === undefined;
      if (show === 'recount') return l.status === 'recount';
      return show !== 'diff' || !['', '0'].includes(countVariance(l));
    });
  });
  protected readonly saving = signal<string | null>(null);
  protected readonly savingAll = signal(false);
  protected readonly busy = signal<CountAction | null>(null);
  protected readonly actionError = signal<ProblemDetails | null>(null);
  protected readonly confirm = signal<CountAction | null>(null);
  protected readonly confirmOpen = signal(false);
  protected readonly postDate = signal(today());
  protected readonly posting = signal<CountPosting | null>(null);

  protected readonly submit = submitState();
  protected readonly foundOpen = signal(false);
  protected readonly foundItem = signal<ItemRef | null>(null);
  protected readonly foundBin = signal<string | null>(null);
  protected readonly foundLot = signal<string | null>(null);
  protected readonly foundQty = signal('');
  protected readonly foundLots = signal<{ value: string; label: string }[]>([]);
  protected readonly binOptions = signal<{ value: string; label: string }[]>([]);

  constructor() {
    effect(() => {
      const id = this.id();
      this.api.findCount(id).subscribe({ next: (c) => this.head.set(c), error: () => undefined });
      this.load();
    });
  }

  protected load(): void {
    const text = (v: string | null | undefined): string => (v !== null && v !== undefined ? trimZeros(toFixed(v, 6)) : '');
    this.sheet.run(this.api.sheet(this.id()), (lines) =>
      this.rows.set(lines.map((line) => (line.status === 'recount' ? { line, qty: '', qty2: '' } : { line, qty: text(line.counted_qty), qty2: text(line.counted_qty2) }))),
    );
  }

  protected dual(l: CountSheetLine): boolean {
    return l.system_qty2 !== undefined || l.counted_qty2 !== undefined;
  }

  protected lineText(status: string): string {
    return { pending: 'Not counted', recount: 'Count again', counted: 'Counted', final: 'Counted twice' }[status] ?? statusLabel(status);
  }

  protected lineTone(status: string): Tone {
    return status === 'recount' ? 'warning' : status === 'counted' || status === 'final' ? 'success' : 'neutral';
  }

  protected setQty(lineId: string, change: Partial<SheetRow>): void {
    this.rows.update((rows) => rows.map((r) => (r.line.line_id === lineId ? { ...r, ...change } : r)));
  }

  /** Sends one line and keeps what the server says about it (within tolerance, or count again). */
  private send(r: SheetRow): Observable<{ status: string }> {
    return this.api.enterCount(this.id(), r.line.line_id, r.qty, this.dual(r.line) && r.qty2 !== '' ? r.qty2 : undefined).pipe(
      tap((res) => {
        if (this.status() === 'draft') this.status.set('counting');
        const again = res.status === 'recount';
        this.rows.update((rows) => rows.map((x) => (x.line.line_id === r.line.line_id ? { ...x, qty: again ? '' : x.qty, line: { ...x.line, counted_qty: r.qty, status: res.status } } : x)));
        if (again) this.toast.warning(`Count ${r.line.item_name} again`, 'The difference is bigger than allowed.');
      }),
    );
  }

  protected save(r: SheetRow): void {
    if (r.qty === '' || dec(r.qty).lt(0)) return;
    this.saving.set(r.line.line_id);
    this.actionError.set(null);
    this.send(r).subscribe({
      next: () => this.saving.set(null),
      error: (e: unknown) => {
        this.saving.set(null);
        this.actionError.set(toProblem(e));
      },
    });
  }

  protected saveAll(): void {
    this.savingAll.set(true);
    this.actionError.set(null);
    from(this.changed())
      .pipe(concatMap((r) => this.send(r)))
      .subscribe({
        complete: () => {
          this.savingAll.set(false);
          this.toast.success('Counts saved');
        },
        error: (e: unknown) => {
          this.savingAll.set(false);
          this.actionError.set(toProblem(e));
        },
      });
  }

  protected openFound(): void {
    this.submit.reset();
    this.setFound(null);
    this.foundQty.set('');
    const wh = this.head()?.warehouse_id;
    if (wh && !this.binOptions().length) {
      this.api.bins(wh).subscribe({ next: (b) => this.binOptions.set(b.filter((x) => x.level === 'bin').map((x) => ({ value: x.id, label: x.code }))), error: () => undefined });
    }
    this.foundOpen.set(true);
  }

  protected setFound(item: ItemRef | null): void {
    this.foundItem.set(item);
    this.foundLot.set(null);
    this.foundLots.set([]);
    if (item?.tracking === 'lot') {
      this.lookups.itemLots(item.id).subscribe({ next: (l) => this.foundLots.set(l.map((x) => ({ value: x.lot_id, label: x.lot_no }))), error: () => undefined });
    }
  }

  protected saveFound(): void {
    const item = this.foundItem();
    const errors: Record<string, string> = {};
    if (!item) errors['item_id'] = 'Choose the item.';
    if (this.foundLots().length && !this.foundLot()) errors['lot_id'] = 'Choose the lot.';
    if (!dec(this.foundQty() || '0').gt(0)) errors['qty'] = 'Enter how much was found.';
    if (!this.submit.check(errors)) return;
    this.submit.run(
      () => this.api.enterFound(this.id(), { bin_id: this.foundBin() ?? undefined, item_id: item!.id, lot_id: this.foundLot() ?? undefined, qty: toQtyString(this.foundQty()) }),
      () => {
        this.foundOpen.set(false);
        this.toast.success(`${item!.name} added to the sheet`);
        this.load();
      },
    );
  }

  protected ask(a: CountAction): void {
    this.confirm.set(a);
    this.confirmOpen.set(true);
  }

  protected act(a: CountAction): void {
    this.confirmOpen.set(false);
    this.busy.set(a);
    this.actionError.set(null);
    const done = (status: string, msg: string): void => {
      this.busy.set(null);
      this.status.set(status);
      this.toast.success(msg);
      this.load();
    };
    const fail = (e: unknown): void => {
      this.busy.set(null);
      this.actionError.set(toProblem(e));
    };
    if (a === 'start') this.api.startCount(this.id()).subscribe({ next: () => done('counting', 'Counting started'), error: fail });
    if (a === 'cancel') this.api.cancelCount(this.id()).subscribe({ next: () => done('cancelled', 'Count cancelled'), error: fail });
    if (a === 'post') {
      this.api.postCount(this.id(), this.postDate()).subscribe({
        next: (p) => {
          this.posting.set(p);
          done('posted', `Count posted: ${p.adjusted} line(s) adjusted`);
        },
        error: fail,
      });
    }
  }

  protected postFacts(p: CountPosting): [string, string][] {
    return [
      ['Lines adjusted', String(p.adjusted)],
      ['Found extra', `${formatQty(p.gain_qty)} · ${formatMoney(p.gain_value)}`],
      ['Missing', `${formatQty(p.loss_qty)} · ${formatMoney(p.loss_value)}`],
    ];
  }
}
