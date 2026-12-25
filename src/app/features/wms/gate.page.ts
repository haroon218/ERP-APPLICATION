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
  FormFieldComponent,
  IconComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SelectComponent,
} from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { submitState } from '../../shared/util/submit';
import { AsnRow, WmsApi, WmsWarehouse } from './wms.api';

/** A vehicle registered at the gate. The server has no list of them, so this device keeps its own. */
export interface GateRow {
  id: string;
  doc_no: string;
  warehouse_id: string;
  vehicle_no: string;
  driver: string;
  phone: string;
  delivery: string;
  notes: string;
  in: string;
  out: string;
}

const KEY = 'erp.wms.gate';
/** Vehicles that left longer ago than this are dropped from the device. */
const KEEP_DAYS = 14;

/** The rows worth keeping: every vehicle still inside, and those that left lately. */
export function keepGate(rows: GateRow[], now: Date): GateRow[] {
  const oldest = new Date(now.getTime() - KEEP_DAYS * 86_400_000).toISOString();
  return rows.filter((r) => !r.out || r.out >= oldest);
}

/** "2 h 05 min" between two moments. */
export function stayText(from: string, to: string): string {
  const min = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

function read(): GateRow[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]') as GateRow[];
  } catch {
    return [];
  }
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
    FormFieldComponent,
    IconComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SelectComponent,
  ],
  template: `
    <erp-page-header title="Gate" subtitle="Vehicles coming in and going out">
      <erp-select [options]="wh.options()" [value]="wh.id()" (valueChange)="wh.choose($event)" ariaLabel="Warehouse" placeholder="Warehouse" />
      <a erp-button routerLink="/warehouse/receiving">Receiving</a>
      <button erp-button variant="primary" type="button" data-gate-in [disabled]="!wh.id()" (click)="openIn()"><erp-icon name="plus" [size]="16" />Vehicle in</button>
    </erp-page-header>

    <div class="doc-stack">
      <erp-problem-note [problem]="outSubmit.problem()" />
      <erp-card [title]="'Inside now (' + inside().length + ')'" [flush]="true">
        @if (!inside().length) {
          <erp-empty-state title="No vehicle inside" message="Register a vehicle when it arrives. A delivery chosen for it is marked as arrived." />
        } @else {
          <div class="scroll">
            <table class="erp-table" data-inside>
              <thead><tr><th>Vehicle</th><th>Driver</th><th>Delivery</th><th>Came in</th><th>Number</th><th></th></tr></thead>
              <tbody>
                @for (r of inside(); track r.id) {
                  <tr>
                    <td><b>{{ r.vehicle_no }}</b>@if (r.notes) {<div class="small">{{ r.notes }}</div>}</td>
                    <td>{{ r.driver }}@if (r.phone) {<div class="small">{{ r.phone }}</div>}</td>
                    <td>{{ r.delivery }}</td>
                    <td>{{ time(r.in) }}<div class="small">{{ stay(r.in, now()) }} ago</div></td>
                    <td>{{ r.doc_no }}</td>
                    <td class="end">@if (canOut) {<button erp-button size="sm" type="button" data-gate-out [loading]="leaving() === r.id" (click)="out(r)">Vehicle out</button>}</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
      </erp-card>
      @if (left().length) {
        <erp-card title="Left" [flush]="true">
          <div class="scroll">
            <table class="erp-table" data-left>
              <thead><tr><th>Vehicle</th><th>Driver</th><th>Delivery</th><th>Date</th><th>In</th><th>Out</th><th>Stayed</th></tr></thead>
              <tbody>
                @for (r of left(); track r.id) {
                  <tr><td><b>{{ r.vehicle_no }}</b></td><td>{{ r.driver }}</td><td>{{ r.delivery }}</td><td>{{ r.in | day }}</td><td>{{ time(r.in) }}</td><td>{{ time(r.out) }}</td><td>{{ stay(r.in, r.out) }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </erp-card>
      }
      <p class="small flat">This screen lists the vehicles registered on this device in the last 14 days. Use one device at each gate.</p>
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
    .flat {
      margin: 0;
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

  private readonly rows = signal<GateRow[]>(keepGate(read(), new Date()));
  protected readonly now = signal(new Date().toISOString());
  private readonly here = computed(() => this.rows().filter((r) => r.warehouse_id === this.wh.id()));
  protected readonly inside = computed(() => this.here().filter((r) => !r.out));
  protected readonly left = computed(() => this.here().filter((r) => r.out));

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
      if (this.wh.id()) this.loadDeliveries();
    });
  }

  private loadDeliveries(): void {
    if (this.auth.can('wms.asn.view')) this.api.asns(this.wh.id(), 'expected', null).subscribe({ next: (p) => this.deliveries.set(p.data), error: () => undefined });
  }

  private keep(rows: GateRow[]): void {
    this.now.set(new Date().toISOString());
    this.rows.set(rows);
    try {
      localStorage.setItem(KEY, JSON.stringify(rows));
    } catch {
      // Storage full or blocked: the list then lasts until the page is closed.
    }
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
        this.keep([
          { id: res.id, doc_no: res.doc_no, warehouse_id: wh, vehicle_no: vehicle, driver: this.driver().trim(), phone: this.phone().trim(), delivery: asn?.doc_no ?? '', notes: this.notes().trim(), in: new Date().toISOString(), out: '' },
          ...this.rows(),
        ]);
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
        this.keep(this.rows().map((x) => (x.id === r.id ? { ...x, out: new Date().toISOString() } : x)));
        this.toast.success(`${r.vehicle_no} has left`);
      },
      () => this.leaving.set(null),
    );
  }
}
