import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ProblemDetails, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import { ToastService } from '../../core/notify/toast.service';
import { GiftCard, LoyaltyAccount, PosApi } from '../../pos/pos.api';
import { AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent } from '../../shared/ui';
import { LookupApi, PartyRef, partyDetail, partyLabel } from '../../shared/data/lookup.api';
import { trimZeros } from '../../shared/util/doc-lines';
import { dec, formatMoney } from '../../shared/util/decimal';

/** What the programme form holds; numbers as typed. */
export interface ProgramDraft {
  points_per_unit: string;
  point_value: string;
  min_redeem_points: string;
  is_active: boolean;
  version: number;
}

/** What is wrong with the programme, as a translation key, or null. */
export function programProblem(p: ProgramDraft): string | null {
  if (!dec(p.points_per_unit || '0').gt(0)) return 'perUnit';
  if (!dec(p.point_value || '0').gt(0)) return 'value';
  if (dec(p.min_redeem_points || '0').lt(0)) return 'minRedeem';
  return null;
}

/** Points a receipt of `amount` earns: whole points, rounded down (as the server does). */
export function pointsFor(p: ProgramDraft, amount: string): string {
  const per = dec(p.points_per_unit || '0');
  return per.gt(0) ? dec(amount || '0').times(per).round(0, 0).toString() : '0';
}

/**
 * Settings → Loyalty and gift cards (X1, ADR-0047; stored value ADR-0020): the points programme (points per rupee,
 * what a point is worth, the fewest points that can be spent) and a card lookup to block a lost card. Cards are
 * sold and spent at the till.
 */
@Component({
  selector: 'erp-loyalty-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, AutocompleteComponent, ButtonComponent, CardComponent, DecimalInputComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent],
  styles: `
    .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 420px), 1fr)); gap: var(--sp-4); align-items: start; }
    .fields { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: var(--sp-4); }
    .check { display: flex; gap: var(--sp-2); align-items: center; margin-top: var(--sp-4); }
    .note { margin-top: var(--sp-4); }
    .foot { display: flex; justify-content: flex-end; gap: var(--sp-2); margin-top: var(--sp-4); }
    .find { display: flex; gap: var(--sp-2); align-items: flex-end; }
    .find > :first-child { flex: 1; min-width: 0; }
    .found { margin-top: var(--sp-4); }
  `,
  template: `
    <erp-page-header [title]="'settings.loyalty.title' | transloco" [subtitle]="'settings.loyalty.subtitle' | transloco" />
    <div class="two">
      <erp-card [title]="'settings.loyalty.program' | transloco">
        <div class="fields">
          <erp-form-field [label]="'settings.loyalty.perUnit' | transloco" [required]="true" [hint]="'settings.loyalty.perUnitHint' | transloco">
            <erp-decimal-input [precision]="4" [value]="p().points_per_unit" (valueChange)="set({ points_per_unit: $event })" [ariaLabel]="'settings.loyalty.perUnit' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.loyalty.value' | transloco" [required]="true" [hint]="'settings.loyalty.valueHint' | transloco">
            <erp-decimal-input [precision]="4" [value]="p().point_value" (valueChange)="set({ point_value: $event })" [ariaLabel]="'settings.loyalty.value' | transloco" />
          </erp-form-field>
          <erp-form-field [label]="'settings.loyalty.minRedeem' | transloco">
            <erp-decimal-input [precision]="0" [value]="p().min_redeem_points" (valueChange)="set({ min_redeem_points: $event })" [ariaLabel]="'settings.loyalty.minRedeem' | transloco" />
          </erp-form-field>
        </div>
        <label class="check"><input type="checkbox" [checked]="p().is_active" (change)="set({ is_active: $any($event.target).checked })" /> {{ 'settings.loyalty.active' | transloco }}</label>
        @if (problem(); as k) {
          @if (touched()) {<div class="note note-warning">{{ 'settings.loyalty.problems.' + k | transloco }}</div>}
        } @else {
          <div class="note note-info">{{ 'settings.loyalty.example' | transloco: { points: example(), value: exampleValue() } }}</div>
        }
        <erp-problem-note [problem]="saveError()" />
        <div class="foot">
          <button erp-button variant="primary" type="button" data-save-loyalty [loading]="saving()" [disabled]="!!problem()" (click)="save()">{{ 'common.save' | transloco }}</button>
        </div>
      </erp-card>
      <div class="doc-stack">
        <erp-card [title]="'settings.loyalty.cards' | transloco">
          <div class="find">
            <erp-form-field [label]="'settings.loyalty.cardNumber' | transloco">
              <erp-input [value]="code()" (valueChange)="code.set($event)" (enter)="find()" [ariaLabel]="'settings.loyalty.cardNumber' | transloco" />
            </erp-form-field>
            <button erp-button type="button" [disabled]="!code().trim()" (click)="find()">{{ 'settings.loyalty.find' | transloco }}</button>
          </div>
          @if (card(); as c) {
            <div class="found" data-card><erp-facts [facts]="cardFacts()" /></div>
            <div class="foot">
              <button erp-button [variant]="c.status === 'active' ? 'danger' : 'secondary'" type="button" (click)="toggleCard(c)">
                {{ (c.status === 'active' ? 'settings.loyalty.block' : 'settings.loyalty.unblock') | transloco }}
              </button>
            </div>
          }
          <erp-problem-note [problem]="cardError()" />
        </erp-card>
        @if (canFindCustomer) {
          <erp-card [title]="'settings.loyalty.customer' | transloco">
            <erp-form-field [label]="'settings.loyalty.customerName' | transloco">
              <erp-autocomplete [search]="lookups.searchCustomers" [display]="partyLabel" [detail]="partyDetail" [selected]="customer()" (selectedChange)="points($any($event))" [ariaLabel]="'settings.loyalty.customerName' | transloco" />
            </erp-form-field>
            @if (account(); as a) {
              <div class="found" data-points><erp-facts [facts]="pointFacts()" /></div>
            }
            <erp-problem-note [problem]="pointsError()" />
          </erp-card>
        }
      </div>
    </div>
  `,
})
export class LoyaltyPage {
  private readonly api = inject(PosApi);
  private readonly ctx = inject(ContextStore);
  private readonly toast = inject(ToastService);
  private readonly t = translator('settings');

  protected readonly p = signal<ProgramDraft>({ points_per_unit: '', point_value: '', min_redeem_points: '0', is_active: true, version: 0 });
  /** A new form does not start with a warning. */
  protected readonly touched = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<ProblemDetails | null>(null);
  protected readonly code = signal('');
  protected readonly card = signal<GiftCard | null>(null);
  protected readonly cardError = signal<ProblemDetails | null>(null);

  protected readonly lookups = inject(LookupApi);
  protected readonly partyLabel = partyLabel;
  protected readonly partyDetail = partyDetail;
  protected readonly canFindCustomer = inject(AuthStore).can('core.customer.view');
  protected readonly customer = signal<PartyRef | null>(null);
  protected readonly account = signal<LoyaltyAccount | null>(null);
  protected readonly pointsError = signal<ProblemDetails | null>(null);
  protected readonly cardFacts = computed<[string, string][]>(() => {
    const c = this.card();
    const t = this.t();
    if (!c) return [];
    return [
      [t('settings.loyalty.balance'), formatMoney(c.balance)],
      [t('settings.loyalty.issued'), formatMoney(c.issued_amount)],
      [t('settings.field.status'), t('settings.loyalty.status.' + c.status)],
      [t('settings.loyalty.expires'), c.expires_on?.slice(0, 10) ?? t('settings.loyalty.never')],
    ];
  });
  protected readonly pointFacts = computed<[string, string][]>(() => {
    const a = this.account();
    const t = this.t();
    if (!a) return [];
    return [
      [t('settings.loyalty.pointsNow'), trimZeros(a.points)],
      [t('settings.loyalty.worth'), formatMoney(a.value)],
    ];
  });

  protected points(p: PartyRef | null): void {
    this.customer.set(p);
    this.account.set(null);
    this.pointsError.set(null);
    if (!p) return;
    this.api.loyaltyAccount(p.id).subscribe({ next: (a) => this.account.set(a), error: (e: unknown) => this.pointsError.set(toProblem(e)) });
  }

  protected problem(): string | null {
    return programProblem(this.p());
  }
  protected example(): string {
    return pointsFor(this.p(), '1000');
  }
  protected exampleValue(): string {
    return formatMoney(dec(this.example()).times(dec(this.p().point_value || '0')).toFixed(2));
  }

  constructor() {
    effect(() => {
      if (this.ctx.companyId()) untracked(() => this.load());
    });
  }

  private load(): void {
    this.api.loyaltyProgram().subscribe({
      // Version 0: no programme yet; keep the suggested starting values.
      next: (x) => {
        if (x.version) this.p.set({ points_per_unit: x.points_per_unit, point_value: x.point_value, min_redeem_points: x.min_redeem_points, is_active: x.is_active, version: x.version });
      },
      error: () => undefined,
    });
  }

  protected set(patch: Partial<ProgramDraft>): void {
    this.touched.set(true);
    this.p.update((x) => ({ ...x, ...patch }));
  }

  protected save(): void {
    if (this.saving() || this.problem()) return;
    this.saving.set(true);
    this.saveError.set(null);
    const x = this.p();
    this.api.saveLoyaltyProgram({ ...x, min_redeem_points: x.min_redeem_points || '0' }).subscribe({
      next: (r) => {
        this.saving.set(false);
        this.set({ version: r.version });
        this.toast.success(this.t()('settings.loyalty.saved'));
      },
      error: (e: unknown) => {
        this.saving.set(false);
        this.saveError.set(toProblem(e));
      },
    });
  }

  protected find(): void {
    this.cardError.set(null);
    this.api.giftCard(this.code().trim()).subscribe({
      next: (c) => this.card.set(c),
      error: (e: unknown) => {
        this.card.set(null);
        this.cardError.set(toProblem(e));
      },
    });
  }

  protected toggleCard(c: GiftCard): void {
    const status = c.status === 'active' ? 'blocked' : 'active';
    this.api.setGiftCardStatus(c.code, status, status === 'blocked' ? 'Blocked in settings' : 'Unblocked in settings').subscribe({
      next: (x) => this.card.set(x),
      error: (e: unknown) => this.cardError.set(toProblem(e)),
    });
  }
}
