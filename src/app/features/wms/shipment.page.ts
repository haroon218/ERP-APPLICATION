import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  ErrorStateComponent,
  FactsComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { dec, formatQty } from '../../shared/util/decimal';
import { hasId } from '../../shared/util/ids';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { PrintButtonComponent } from '../purchase/doc-bits';
import { shipmentStatus } from './shipping.page';
import { PackingSlip, Shipment, WmsApi } from './wms.api';

/** One shipment: what left, with whom, and the proof that it arrived. */
@Component({
  selector: 'erp-shipment-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    ErrorStateComponent,
    FactsComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
    PrintButtonComponent,
  ],
  template: `
    @if (shipment.error(); as err) {
      <erp-page-header title="Shipment" back="/warehouse/shipping" backLabel="Shipping" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!shipment.data()) {
      <erp-page-header title="Shipment" back="/warehouse/shipping" backLabel="Shipping" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let s = shipment.data()!;
      <erp-page-header [title]="s.doc_no" [subtitle]="s.carrier || 'Own delivery'" back="/warehouse/shipping" backLabel="Shipping">
        <erp-badge header-badge [tone]="s.status === 'delivered' ? 'success' : 'info'">{{ statusText(s.status) }}</erp-badge>
        @if (order()) {<erp-print-button doc="wms.packing_slip" [id]="order()" label="Packing slip" />}
        @if (canDeliver && s.status === 'dispatched') {<button erp-button variant="primary" type="button" data-delivered (click)="ask()">Mark delivered</button>}
      </erp-page-header>
      <div class="doc-split">
        <erp-card [title]="'Cartons of this order'" [flush]="true">
          @if (!order()) {
            <p class="pad muted">Open the shipment from the shipping list to see its cartons.</p>
          } @else if (!cartons().length) {
            <p class="pad muted">{{ slip.loading() ? 'Loading' : 'No cartons found.' }}</p>
          } @else {
            <div class="scroll">
              <table class="erp-table" data-shipment-cartons>
                <thead><tr><th>Carton</th><th>Item</th><th>Lot</th><th class="num">Quantity</th></tr></thead>
                <tbody>
                  @for (c of cartons(); track c.package_id) {
                    @for (l of c.lines; track $index) {
                      <tr>
                        <td>@if ($first) {<b>{{ c.doc_no }}</b>&ngsp;<span class="muted">{{ c.carton_type }}</span>}</td>
                        <td>{{ l.item_name }}</td>
                        <td>{{ l.lot_no }}</td>
                        <td class="num">{{ l.qty | qty }} {{ l.uom }}</td>
                      </tr>
                    }
                  }
                </tbody>
              </table>
            </div>
          }
        </erp-card>
        <erp-card title="Details">
          <erp-facts [facts]="facts()" />
          <ul class="links">
            @if (hasId(s.delivery_id) && canSales) {<li>Delivery <a class="text-link" data-delivery routerLink="/sales/deliveries">{{ s.delivery_doc_no }}</a></li>}
            @if (order()) {<li><a class="text-link" [routerLink]="['/warehouse/shipping', order()]">The order in shipping</a></li>}
          </ul>
        </erp-card>
      </div>

      <erp-dialog title="Mark as delivered" [(visible)]="open">
        <div class="doc-stack">
          <erp-problem-note [problem]="submit.problem()" />
          <erp-form-field label="Received by" [required]="true" [error]="submit.errors()['received_by']"><erp-input [(value)]="receivedBy" ariaLabel="Received by" /></erp-form-field>
          <erp-form-field label="Proof of delivery" hint="Number of the signed note, or a photo reference"><erp-input [(value)]="podRef" ariaLabel="Proof of delivery" /></erp-form-field>
        </div>
        <div dialog-footer>
          <button erp-button type="button" (click)="open.set(false)">Go back</button>
          <button erp-button variant="primary" type="button" data-save-delivered [loading]="submit.saving()" (click)="delivered()">Mark delivered</button>
        </div>
      </erp-dialog>
    }
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .pad {
      margin: 0;
      padding: var(--sp-4);
    }
    .links {
      list-style: none;
      margin: var(--sp-3) 0 0;
      padding: 0;
      display: grid;
      gap: var(--sp-2);
    }
  `,
})
export class ShipmentPage {
  private readonly api = inject(WmsApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  readonly id = input.required<string>();
  /** The order the cartons belong to: the shipment itself does not name it. */
  readonly order = input<string>('');
  protected readonly canDeliver = this.auth.can('wms.shipment.edit');
  protected readonly canSales = this.auth.can('sales.delivery.view');
  protected readonly hasId = hasId;
  protected readonly statusText = shipmentStatus;

  protected readonly shipment = loadState<Shipment>();
  protected readonly slip = loadState<PackingSlip>();
  protected readonly cartons = computed(() => (this.slip.data()?.cartons ?? []).filter((c) => c.status !== 'packed' && c.status !== 'cancelled'));
  protected readonly facts = computed<[string, string][]>(() => {
    const s = this.shipment.data();
    if (!s) return [];
    const rows: [string, string][] = [
      ['Carrier', s.carrier || 'Own delivery'],
      ['Tracking number', s.tracking_no || 'None'],
      ['Weight', dec(s.total_weight || '0').gt(0) ? `${formatQty(s.total_weight)} kg` : 'Not weighed'],
    ];
    if (s.received_by) rows.push(['Received by', s.received_by]);
    if (s.pod_ref) rows.push(['Proof of delivery', s.pod_ref]);
    return rows;
  });

  protected readonly open = signal(false);
  protected readonly receivedBy = signal('');
  protected readonly podRef = signal('');
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
    effect(() => {
      if (this.order()) this.slip.run(this.api.packingSlip(this.order()));
    });
  }

  protected load(): void {
    this.shipment.run(this.api.shipment(this.id()));
  }

  protected ask(): void {
    this.submit.reset();
    this.open.set(true);
  }

  protected delivered(): void {
    if (!this.submit.check(this.receivedBy().trim() ? {} : { received_by: 'Who took the goods?' })) return;
    this.submit.run(
      () => this.api.delivered(this.id(), this.podRef().trim(), this.receivedBy().trim()),
      () => {
        this.open.set(false);
        this.toast.success('Marked as delivered');
        this.load();
      },
    );
  }
}
