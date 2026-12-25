import { ChangeDetectionStrategy, Component, computed, effect, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { DayPipe, MoneyPipe, QtyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { dec, formatMoney, HIDDEN } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { loadState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { PrintButtonComponent, warehouseNames } from './doc-bits';
import { ProcureApi, PurchaseReturn } from './procure.api';

/** One return to a vendor (debit note): what went back and what came off the vendor's balance. */
@Component({
  selector: 'erp-purchase-return-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, DayPipe, MoneyPipe, QtyPipe, BadgeComponent, ButtonComponent, CardComponent, ErrorStateComponent, FactsComponent, PageHeaderComponent, PrintButtonComponent, SkeletonComponent],
  template: `
    @if (doc.error(); as err) {
      <erp-page-header title="Purchase return" back="/purchase/returns" backLabel="Purchase returns" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!doc.data()) {
      <erp-page-header title="Purchase return" back="/purchase/returns" backLabel="Purchase returns" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let r = doc.data()!;
      <erp-page-header [title]="r.doc_no" [subtitle]="r.vendor_name" back="/purchase/returns" backLabel="Purchase returns">
        <erp-badge header-badge [tone]="tone(r.status)">{{ label(r.status) }}</erp-badge>
        <erp-print-button doc="purchase.purchase_return" [id]="r.id" />
        @if (has(r.vendor_bill_id)) {<a erp-button [routerLink]="['/purchase/bills', r.vendor_bill_id]">Open bill {{ r.vendor_bill_no }}</a>}
        @if (has(r.grn_id)) {<a erp-button [routerLink]="['/purchase/grns', r.grn_id]">Open receipt {{ r.grn_no }}</a>}
      </erp-page-header>
      <div class="kpis">
        <div><b>{{ credit() }}</b><span>Off what you owe</span></div>
        <div><b>{{ cost() }}</b><span>Cost that left stock</span></div>
        <div><b>{{ r.doc_date | day }}</b><span>Date</span></div>
      </div>
      <div class="doc-split">
        <erp-card title="What went back" [flush]="true">
          <div class="scroll">
            <table class="erp-table" data-return-lines>
              <thead><tr><th>Item</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Amount</th><th class="num">Tax</th></tr></thead>
              <tbody>
                @for (l of r.lines ?? []; track l.id) {
                  <tr>
                    <td><a [routerLink]="['/items', l.item_id]">{{ l.item_name }}</a></td>
                    <td class="num">{{ l.qty | qty }}</td>
                    <td class="num">{{ l.unit_price | money: 2 }}</td>
                    <td class="num">{{ l.line_total | money }}</td>
                    <td class="num">{{ l.tax_amount | money }}</td>
                  </tr>
                }
              </tbody>
              <tfoot><tr><th colspan="3">Total with tax</th><th class="num">{{ r.total | money }}</th><th class="num">{{ r.tax_total | money }}</th></tr></tfoot>
            </table>
          </div>
        </erp-card>
        <erp-card title="Details"><erp-facts [facts]="facts()" /></erp-card>
      </div>
    }
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
  `,
})
export class PurchaseReturnDetailPage {
  private readonly api = inject(ProcureApi);
  readonly id = input.required<string>();
  protected readonly doc = loadState<PurchaseReturn>();
  protected readonly tone = statusTone;
  protected readonly label = statusLabel;
  protected readonly has = hasId;
  private readonly seeCost = inject(AuthStore).can('inventory.cost.view');
  private readonly places = warehouseNames();
  protected readonly credit = computed(() => formatMoney(dec(this.doc.data()?.total ?? '0').minus(dec(this.doc.data()?.wht_total || '0'))));
  protected readonly cost = computed(() => (this.seeCost ? formatMoney(this.doc.data()?.cost_total ?? '0') : HIDDEN));
  protected readonly facts = computed<[string, string][]>(() => {
    const r = this.doc.data();
    return r ? [['Reason', r.reason || 'Not given'], ['From warehouse', this.places()[r.warehouse_id] ?? '']] : [];
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.doc.run(this.api.return(this.id()));
  }
}
