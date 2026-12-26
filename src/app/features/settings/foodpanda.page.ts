import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { Observable } from 'rxjs';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { FoodpandaOrder, FoodpandaOutlet, FoodpandaSettings, FoodpandaStore, PosApi } from '../../pos/pos.api';
import { BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { dec, formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { RegistersApi } from './registers.api';
import { SETTINGS_FORM_STYLES } from './settings-shared';

const blankOutlet = () => ({ id: '', name: '', chain_code: '', vendor_code: '', global_entity_id: 'FP_PK', terminal_id: '', is_active: true });

/** What still has to be done before orders arrive, first step first (`settings.foodpanda.step.<code>`). */
export function foodpandaStep(s: FoodpandaSettings): 'credentials' | 'outlet' | 'switchOn' | 'done' {
  if (!s.username || !s.has_password || !s.has_secret) return 'credentials';
  if (!s.outlets.some((o) => o.is_active)) return 'outlet';
  return s.is_active ? 'done' : 'switchOn';
}

/**
 * Settings → Foodpanda: the connection (credentials Foodpanda issued), the outlets with the id to give to Foodpanda,
 * opening and pausing an outlet there, the orders, and what Foodpanda owes with its payouts.
 */
@Component({
  selector: 'erp-foodpanda-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, BadgeComponent, ButtonComponent, CardComponent, DecimalInputComponent, DialogComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent],
  styles: [
    SETTINGS_FORM_STYLES,
    `.stack { display: grid; gap: var(--sp-4); }
     .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: var(--sp-4); }
     .row { display: flex; flex-wrap: wrap; gap: var(--sp-3); align-items: center; }
     .check { margin-top: 0; }
     code { user-select: all; overflow-wrap: anywhere; }
     .scroll { overflow-x: auto; }
     .big { font-size: 22px; font-weight: 700; }`,
  ],
  template: `
    <erp-page-header [title]="'settings.foodpanda.title' | transloco" [subtitle]="'settings.foodpanda.subtitle' | transloco">
      <button erp-button type="button" [disabled]="saving() || !s()?.has_password" (click)="check()">{{ 'settings.foodpanda.test' | transloco }}</button>
      <button erp-button variant="primary" type="button" [disabled]="saving() || !s()" (click)="save()">{{ 'common.save' | transloco }}</button>
    </erp-page-header>
    <erp-problem-note [problem]="problem()" />
    @if (data.error(); as e) {
      <erp-error-state [problem]="e" (retry)="load()" />
    } @else if (s(); as v) {
      <div class="doc-stack">
        <erp-card>
          <div class="row">
            <erp-badge [tone]="step() === 'done' ? 'success' : 'warning'">{{ (v.is_active ? 'settings.foodpanda.on' : 'settings.foodpanda.off') | transloco }}</erp-badge>
            <span>{{ 'settings.foodpanda.step.' + step() | transloco }}</span>
          </div>
        </erp-card>
        <erp-card [title]="'settings.foodpanda.connection' | transloco">
          <div class="stack">
            <p class="muted">{{ 'settings.foodpanda.connectionHelp' | transloco }}</p>
            <div class="two">
              <erp-form-field [label]="'settings.foodpanda.username' | transloco"><erp-input [(value)]="username" [ariaLabel]="'settings.foodpanda.username' | transloco" /></erp-form-field>
              <erp-form-field [label]="'settings.foodpanda.password' | transloco" [hint]="(v.has_password ? 'settings.foodpanda.keep' : 'settings.foodpanda.sealed') | transloco"><erp-input type="password" [(value)]="password" [ariaLabel]="'settings.foodpanda.password' | transloco" /></erp-form-field>
              <erp-form-field [label]="'settings.foodpanda.secret' | transloco" [hint]="(v.has_secret ? 'settings.foodpanda.keep' : 'settings.foodpanda.sealed') | transloco"><erp-input type="password" [(value)]="secret" [ariaLabel]="'settings.foodpanda.secret' | transloco" /></erp-form-field>
              <erp-form-field [label]="'settings.foodpanda.apiUrl' | transloco" [hint]="'settings.foodpanda.apiUrlHint' | transloco"><erp-input [(value)]="apiUrl" [ariaLabel]="'settings.foodpanda.apiUrl' | transloco" /></erp-form-field>
            </div>
            <p>{{ 'settings.foodpanda.baseUrl' | transloco }} <code data-base-url>{{ baseUrl() }}</code></p>
            <label class="check"><input type="checkbox" data-courier [checked]="courierPays()" (change)="courierPays.set($any($event.target).checked)" /> {{ 'settings.foodpanda.courierPays' | transloco }}</label>
            <label class="check"><input type="checkbox" data-active [checked]="active()" (change)="active.set($any($event.target).checked)" /> {{ 'settings.foodpanda.active' | transloco }}</label>
          </div>
        </erp-card>

        <erp-card [flush]="true" [title]="'settings.foodpanda.outlets' | transloco">
          @if (v.version > 0) {
            <button card-actions erp-button size="sm" type="button" (click)="edit(null)"><erp-icon name="plus" [size]="14" /> {{ 'settings.foodpanda.addOutlet' | transloco }}</button>
          }
          <div class="scroll"><table class="erp-table" [attr.aria-label]="'settings.foodpanda.outlets' | transloco">
            <thead><tr><th>{{ 'settings.foodpanda.outlet' | transloco }}</th><th>{{ 'settings.foodpanda.remoteId' | transloco }}</th><th>{{ 'settings.foodpanda.till' | transloco }}</th><th>{{ 'settings.foodpanda.onFoodpanda' | transloco }}</th><th></th></tr></thead>
            <tbody>
              @for (o of v.outlets; track o.id) {
                <tr>
                  <td>{{ o.name }} @if (!o.is_active) { <erp-badge>{{ 'settings.foodpanda.off' | transloco }}</erp-badge> }</td>
                  <td><code>{{ o.remote_id }}</code></td>
                  <td>{{ o.terminal_name }}</td>
                  <td>
                    @if (stores()[o.id]; as list) {
                      @for (st of list; track $index) { <erp-badge [tone]="st.availabilityState === 'OPEN' ? 'success' : 'warning'">{{ 'settings.foodpanda.state.' + st.availabilityState | transloco }}</erp-badge> } @empty { {{ 'settings.foodpanda.state.UNKNOWN' | transloco }} }
                    } @else {
                      <button erp-button size="sm" type="button" [disabled]="saving() || !o.chain_code" (click)="store(o)">{{ 'settings.foodpanda.ask' | transloco }}</button>
                    }
                  </td>
                  <td class="row">
                    <button erp-button size="sm" type="button" (click)="edit(o)">{{ 'settings.foodpanda.edit' | transloco }}</button>
                    @if (stores()[o.id]?.length) {
                      <button erp-button size="sm" type="button" [disabled]="saving()" (click)="setStore(o, 'OPEN', 0)">{{ 'settings.foodpanda.openNow' | transloco }}</button>
                      <button erp-button size="sm" type="button" [disabled]="saving()" (click)="setStore(o, 'CLOSED_UNTIL', 30)">{{ 'settings.foodpanda.pause' | transloco }}</button>
                      <button erp-button size="sm" type="button" [disabled]="saving()" (click)="setStore(o, 'CLOSED_TODAY', 0)">{{ 'settings.foodpanda.closeToday' | transloco }}</button>
                    }
                  </td>
                </tr>
              } @empty {
                <tr><td colspan="5" class="muted">{{ (v.version > 0 ? 'settings.foodpanda.noOutlets' : 'settings.foodpanda.saveFirst') | transloco }}</td></tr>
              }
            </tbody>
          </table></div>
        </erp-card>

        <erp-card [title]="'settings.foodpanda.money' | transloco">
          <div class="stack">
            <p>{{ 'settings.foodpanda.owes' | transloco }} <span class="big" data-owes>{{ money(v.owes) }}</span></p>
            @if (positive(v.owes)) {
              <p class="muted">{{ 'settings.foodpanda.payoutHelp' | transloco }}</p>
              <div class="two">
                <erp-form-field [label]="'settings.foodpanda.received' | transloco"><erp-decimal-input [precision]="2" [(value)]="received" [ariaLabel]="'settings.foodpanda.received' | transloco" /></erp-form-field>
                <erp-form-field [label]="'settings.foodpanda.commission' | transloco"><erp-decimal-input [precision]="2" [(value)]="commission" [ariaLabel]="'settings.foodpanda.commission' | transloco" /></erp-form-field>
                <erp-form-field [label]="'settings.foodpanda.reference' | transloco"><erp-input [(value)]="reference" [ariaLabel]="'settings.foodpanda.reference' | transloco" /></erp-form-field>
              </div>
              <div><button erp-button type="button" data-payout [disabled]="saving() || !(positive(received()) || positive(commission()))" (click)="payout()">{{ 'settings.foodpanda.recordPayout' | transloco }}</button></div>
            }
          </div>
        </erp-card>

        <erp-card [flush]="true" [title]="'settings.foodpanda.orders' | transloco">
          <div class="scroll"><table class="erp-table" [attr.aria-label]="'settings.foodpanda.orders' | transloco">
            <thead><tr><th>{{ 'settings.foodpanda.order' | transloco }}</th><th>{{ 'settings.foodpanda.outlet' | transloco }}</th><th>{{ 'settings.foodpanda.status' | transloco }}</th><th class="num">{{ 'settings.foodpanda.total' | transloco }}</th><th>{{ 'settings.foodpanda.invoice' | transloco }}</th><th>{{ 'settings.foodpanda.note' | transloco }}</th></tr></thead>
            <tbody>
              @for (o of orders.data() ?? []; track o.id) {
                <tr>
                  <td>#{{ o.short_code || o.code }} <span class="muted">{{ when(o.received_at) }}</span></td>
                  <td>{{ o.outlet_name }}</td>
                  <td><erp-badge [tone]="tone(o)">{{ 'settings.foodpanda.orderStatus.' + o.status | transloco }}</erp-badge></td>
                  <td class="num">{{ money(o.total) }}</td>
                  <td>{{ o.doc_no }}</td>
                  <td>{{ o.told === 'failed' ? o.told_error : o.note }}</td>
                </tr>
              } @empty {
                <tr><td colspan="6" class="muted">{{ 'settings.foodpanda.noOrders' | transloco }}</td></tr>
              }
            </tbody>
          </table></div>
        </erp-card>
      </div>
    } @else {
      <erp-skeleton />
    }
    <erp-dialog [side]="true" width="420px" [visible]="editing()" (visibleChange)="editing.set($event)" [title]="(o().id ? 'settings.foodpanda.editOutlet' : 'settings.foodpanda.addOutlet') | transloco">
      <div class="stack">
        <erp-problem-note [problem]="outletProblem()" />
        <erp-form-field [label]="'settings.foodpanda.outlet' | transloco" [required]="true"><erp-input [value]="o().name" (valueChange)="setO({ name: $event })" [ariaLabel]="'settings.foodpanda.outlet' | transloco" /></erp-form-field>
        <erp-form-field [label]="'settings.foodpanda.till' | transloco" [required]="true" [hint]="'settings.foodpanda.tillHint' | transloco"><erp-select [options]="tills()" [value]="o().terminal_id" (valueChange)="setO({ terminal_id: $event ?? '' })" [ariaLabel]="'settings.foodpanda.till' | transloco" /></erp-form-field>
        <erp-form-field [label]="'settings.foodpanda.chain' | transloco" [hint]="'settings.foodpanda.chainHint' | transloco"><erp-input [value]="o().chain_code" (valueChange)="setO({ chain_code: $event })" [ariaLabel]="'settings.foodpanda.chain' | transloco" /></erp-form-field>
        <erp-form-field [label]="'settings.foodpanda.vendor' | transloco"><erp-input [value]="o().vendor_code" (valueChange)="setO({ vendor_code: $event })" [ariaLabel]="'settings.foodpanda.vendor' | transloco" /></erp-form-field>
        <erp-form-field [label]="'settings.foodpanda.entity' | transloco" [hint]="'settings.foodpanda.entityHint' | transloco"><erp-input [value]="o().global_entity_id" (valueChange)="setO({ global_entity_id: $event })" [ariaLabel]="'settings.foodpanda.entity' | transloco" /></erp-form-field>
        <label class="check"><input type="checkbox" [checked]="o().is_active" (change)="setO({ is_active: $any($event.target).checked })" /> {{ 'settings.foodpanda.takes' | transloco }}</label>
      </div>
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="editing.set(false)">{{ 'common.cancel' | transloco }}</button>
        <button erp-button variant="primary" type="button" [disabled]="saving() || !o().name.trim() || !o().terminal_id" (click)="saveOutlet()">{{ 'common.save' | transloco }}</button>
      </ng-container>
    </erp-dialog>
  `,
})
export class FoodpandaPage {
  private readonly api = inject(PosApi);
  private readonly registers = inject(RegistersApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly data = loadState<FoodpandaSettings>();
  protected readonly orders = loadState<FoodpandaOrder[]>();
  protected readonly s = signal<FoodpandaSettings | null>(null);
  protected readonly step = computed(() => (this.s() ? foodpandaStep(this.s()!) : 'credentials'));
  protected readonly baseUrl = computed(() => location.origin + (this.s()?.base_path ?? ''));
  protected readonly username = signal('');
  protected readonly password = signal('');
  protected readonly secret = signal('');
  protected readonly apiUrl = signal('');
  protected readonly courierPays = signal(false);
  protected readonly active = signal(false);
  protected readonly tills = signal<{ value: string; label: string }[]>([]);
  protected readonly stores = signal<Record<string, FoodpandaStore[]>>({});
  protected readonly editing = signal(false);
  protected readonly o = signal(blankOutlet());
  protected readonly received = signal('');
  protected readonly commission = signal('');
  protected readonly reference = signal('');
  protected readonly saving = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly outletProblem = signal<ProblemDetails | null>(null);
  protected readonly money = formatMoney;

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  protected load(): void {
    this.s.set(null);
    this.stores.set({});
    this.data.run(this.api.foodpandaSettings(), (v) => this.show(v));
    this.orders.run(this.api.foodpandaOrders());
    this.registers.registers().subscribe({ next: (r) => this.tills.set(r.filter((x) => x.is_active).map((x) => ({ value: x.id, label: x.name }))), error: () => this.tills.set([]) });
  }

  private show(v: FoodpandaSettings): void {
    this.s.set(v);
    this.username.set(v.username);
    this.apiUrl.set(v.api_url);
    this.courierPays.set(v.courier_pays);
    this.active.set(v.is_active);
    this.password.set('');
    this.secret.set('');
  }

  protected positive(v: string): boolean {
    return !!v && dec(v).gt(0);
  }

  protected when(at: string): string {
    return new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  protected tone(o: FoodpandaOrder): 'success' | 'danger' | 'warning' | 'neutral' {
    return o.status === 'waiting' ? 'warning' : o.status === 'cancelled' || o.status === 'rejected' ? 'danger' : 'success';
  }

  protected save(): void {
    const v = this.s();
    if (!v) return;
    // An empty password or secret is left out, which keeps the stored one.
    const body = {
      is_active: this.active(), api_url: this.apiUrl().trim(), username: this.username().trim(), courier_pays: this.courierPays(), version: v.version,
      ...(this.password().trim() ? { password: this.password().trim() } : {}), ...(this.secret().trim() ? { secret: this.secret().trim() } : {}),
    };
    this.run(this.problem, this.api.saveFoodpandaSettings(body), (n) => {
      this.show(n);
      this.toast.success(this.t()('settings.foodpanda.saved'));
    });
  }

  protected check(): void {
    this.run(this.problem, this.api.checkFoodpanda(), () => this.toast.success(this.t()('settings.foodpanda.testOk')));
  }

  protected edit(o: FoodpandaOutlet | null): void {
    this.o.set(o ? { ...o } : { ...blankOutlet(), terminal_id: this.tills()[0]?.value ?? '' });
    this.outletProblem.set(null);
    this.editing.set(true);
  }

  protected setO(change: Partial<ReturnType<typeof blankOutlet>>): void {
    this.o.update((o) => ({ ...o, ...change }));
  }

  protected saveOutlet(): void {
    const { id, name, chain_code, vendor_code, global_entity_id, terminal_id, is_active } = this.o();
    this.run(this.outletProblem, this.api.saveFoodpandaOutlet(id, { name, chain_code, vendor_code, global_entity_id, terminal_id, is_active }), (n) => {
      this.s.set(n);
      this.editing.set(false);
      this.toast.success(this.t()('settings.foodpanda.saved'));
    });
  }

  protected store(o: FoodpandaOutlet): void {
    this.run(this.problem, this.api.foodpandaStore(o.id), (list) => this.stores.update((x) => ({ ...x, [o.id]: list })));
  }

  protected setStore(o: FoodpandaOutlet, state: string, minutes: number): void {
    this.run(this.problem, this.api.setFoodpandaStore(o.id, { state, minutes, reason: '' }), (list) => this.stores.update((x) => ({ ...x, [o.id]: list })));
  }

  protected payout(): void {
    const body = { received: this.received() || '0', commission: this.commission() || '0', reference: this.reference().trim() };
    this.run(this.problem, this.api.foodpandaPayout(body), (n) => {
      this.s.set(n);
      this.received.set('');
      this.commission.set('');
      this.reference.set('');
      this.toast.success(this.t()('settings.foodpanda.payoutSaved'));
    });
  }

  private run<T>(problem: typeof this.problem, source: Observable<T>, done: (v: T) => void): void {
    if (this.saving()) return;
    this.saving.set(true);
    problem.set(null);
    source.subscribe({
      next: (v) => {
        this.saving.set(false);
        done(v);
      },
      error: (e: unknown) => {
        this.saving.set(false);
        problem.set(toProblem(e));
      },
    });
  }
}
