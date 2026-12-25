import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe } from '../../shared/pipes/format.pipes';
import {
  ButtonComponent,
  CardComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { listState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { AsnRow, GateRow, WmsApi, WmsWarehouse } from './wms.api';

/** "2 h 05 min" between two moments. */
export function stayText(from: string, to: string): string {
  const min = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

/** The gate: vehicles that came in, and letting them out again. */
@Component({
  selector: 'erp-gate-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DayPipe,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
    SkeletonComponent,
  ],
  template: `
    <erp-page-header title="Gate" subtitle="Vehicles coming in and going out">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/receiving">Receiving</a>
      <button erp-button variant="primary" type="button" data-gate-in [disabled]="!wh.id()" (click)="openIn()"><erp-icon name="plus" [size]="16" />Vehicle in</button>
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="outSubmit.problem()" />
      <erp-card [title]="'Inside now' + (inside.rows().length ? ' (' + inside.rows().length + (inside.hasMore() ? '+' : '') + ')' : '')" [flush]="true">
        @if (inside.error(); as err) {
          <erp-error-state [problem]="err" (retry)="reload()" />
        } @else if (inside.loading() && !inside.rows().length) {
          <div class="pad"><erp-skeleton [lines]="3" height="24px" /></div>
        } @else if (!inside.rows().length) {
          <erp-empty-state title="No vehicle inside" message="Register a vehicle when it arrives. A delivery chosen for it is marked as arrived." />
        } @else {
          <div class="scroll">
            <table class="erp-table" data-inside>
              <thead><tr><th>Vehicle</th><th>Driver</th><th>Delivery</th><th>Came in</th><th>Number</th><th></th></tr></thead>
              <tbody>
                @for (r of inside.rows(); track r.id) {
                  <tr>
                    <td><b>{{ r.vehicle_no }}</b>@if (r.notes) {<div class="small">{{ r.notes }}</div>}</td>
                    <td>{{ r.driver_name }}@if (r.driver_phone) {<div class="small">{{ r.driver_phone }}</div>}</td>
                    <td>{{ r.asn_no }}</td>
                    <td>{{ time(r.time_in) }}<div class="small">{{ stay(r.time_in, now()) }} ago</div></td>
                    <td>{{ r.doc_no }}</td>
                    <td class="end">@if (canOut) {<button erp-button size="sm" type="button" data-gate-out [loading]="leaving() === r.id" (click)="out(r)">Vehicle out</button>}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
          @if (inside.hasMore()) {<div class="pad"><button erp-button type="button" [loading]="inside.loading()" (click)="inside.more()">Show more</button></div>}
        }
      </erp-card>
      @if (left.rows().length) {
        <erp-card title="Left" [flush]="true">
          <div class="scroll">
            <table class="erp-table" data-left>
              <thead><tr><th>Vehicle</th><th>Driver</th><th>Delivery</th><th>Date</th><th>In</th><th>Out</th><th>Stayed</th></tr></thead>
              <tbody>
                @for (r of left.rows(); track r.id) {
                  <tr><td><b>{{ r.vehicle_no }}</b></td><td>{{ r.driver_name }}</td><td>{{ r.asn_no }}</td><td>{{ r.time_in | day }}</td><td>{{ time(r.time_in) }}</td><td>{{ time(r.time_out!) }}</td><td>{{ stay(r.time_in, r.time_out!) }}</td></tr>
                }
              </tbody>
            </table>
          </div>
          @if (left.hasMore()) {<div class="pad"><button erp-button type="button" data-more-left [loading]="left.loading()" (click)="left.more()">Show more</button></div>}
        </erp-card>
      }
    </div>

    <erp-dialog [side]="true" width="440px" title="Vehicle in" [(visible)]="open">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <erp-form-field label="Vehicle number" [required]="true" [error]="submit.errors()['vehicle_no']"><erp-input [(value)]="vehicle" placeholder="LEA-1234" ariaLabel="Vehicle number" /></erp-form-field>
        <erp-form-field label="Driver"><erp-input [(value)]="driver" ariaLabel="Driver" /></erp-form-field>
        <erp-form-field label="Driver's phone"><erp-input [(value)]="phone" type="tel" ariaLabel="Driver's phone" /></erp-form-field>
        @if (deliveries().length) {
          <erp-form-field label="Brings delivery" hint="The delivery is then marked as arrived">
            <erp-select [options]="deliveryOptions()" [(value)]="asnId" [clearable]="true" placeholder="None" ariaLabel="Brings delivery" />
          </erp-form-field>
        }
        <erp-form-field label="Note"><erp-input [(value)]="notes" ariaLabel="Note" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" data-save-gate [loading]="submit.saving()" (click)="save()">Let in</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .scroll {
      overflow-x: auto;
    }
    .small {
      font-size: 12.5px;
      color: var(--text-muted);
    }
    .pad {
      padding: var(--sp-4);
    }
    .end {
      text-align: end;
    }
  `,
})
export class GatePage {
  private readonly api = inject(WmsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly wh = inject(WmsWarehouse);
  protected readonly canOut = this.auth.can('wms.gate_entry.edit');
  protected readonly stay = stayText;

  protected readonly now = signal(new Date().toISOString());
  protected readonly inside = listState<GateRow>((cursor) => this.api.gateEntries(this.wh.id()!, 'in', cursor));
  protected readonly left = listState<GateRow>((cursor) => this.api.gateEntries(this.wh.id()!, 'out', cursor));

  protected readonly deliveries = signal<AsnRow[]>([]);
  protected readonly deliveryOptions = computed(() => this.deliveries().map((a) => ({ value: a.id, label: `${a.doc_no}${a.expected_date ? ' · expected ' + a.expected_date.slice(0, 10) : ''}` })));
  protected readonly open = signal(false);
  protected readonly vehicle = signal('');
  protected readonly driver = signal('');
  protected readonly phone = signal('');
  protected readonly asnId = signal<string | null>(null);
  protected readonly notes = signal('');
  protected readonly submit = submitState();
  protected readonly outSubmit = submitState();
  protected readonly leaving = signal<string | null>(null);

  constructor() {
    this.wh.load();
    effect(() => {
      if (!this.wh.id()) return;
      this.reload();
      this.loadDeliveries();
    });
  }

  private loadDeliveries(): void {
    if (this.auth.can('wms.asn.view')) this.api.asns(this.wh.id(), 'expected', null).subscribe({ next: (p) => this.deliveries.set(p.data), error: () => undefined });
  }

  protected reload(): void {
    this.now.set(new Date().toISOString());
    this.inside.reload();
    this.left.reload();
  }

  protected time(at: string): string {
    const d = new Date(at);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  protected openIn(): void {
    this.submit.reset();
    this.vehicle.set('');
    this.driver.set('');
    this.phone.set('');
    this.asnId.set(null);
    this.notes.set('');
    this.open.set(true);
  }

  protected save(): void {
    const wh = this.wh.id();
    const vehicle = this.vehicle().trim().toUpperCase();
    if (!wh || !this.submit.check(vehicle ? {} : { vehicle_no: 'Enter the vehicle number.' })) return;
    const asn = this.deliveries().find((a) => a.id === this.asnId());
    this.submit.run(
      (key) =>
        this.api.gateIn({ warehouse_id: wh, asn_id: asn?.id, vehicle_no: vehicle, driver_name: opt(this.driver()), driver_phone: opt(this.phone()), notes: opt(this.notes()) }, key),
      (res) => {
        this.reload();
        this.open.set(false);
        this.toast.success(`${vehicle} is in`, res.doc_no);
        this.loadDeliveries();
      },
    );
  }

  protected out(r: GateRow): void {
    this.leaving.set(r.id);
    this.outSubmit.run(
      () => this.api.gateOut(r.id),
      () => {
        this.leaving.set(null);
        this.reload();
        this.toast.success(`${r.vehicle_no} has left`);
      },
      () => this.leaving.set(null),
    );
  }
}
