import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent } from '../../shared/ui';
import { dec, sub } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { AccountsApi, MoneyAccount } from './accounts.api';
import { Asset, AssetsApi, DisposalFigures, gainText } from './assets.api';
import { paidFromOptions } from './expense-form.page';

/** Drawer to sell or scrap an asset: shows the depreciation still to charge and the gain or loss before anything is posted. */
@Component({
  selector: 'erp-asset-disposal',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoneyPipe, ButtonComponent, DecimalInputComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent, SkeletonComponent],
  template: `
    <erp-dialog [title]="'Sell or scrap ' + asset().code" [(visible)]="visible" [side]="true" width="460px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <div class="seg" role="group" aria-label="What happens to it">
          <button type="button" [attr.aria-pressed]="kind() === 'sale'" (click)="kind.set('sale')">Sold</button>
          <button type="button" [attr.aria-pressed]="kind() === 'scrap'" (click)="kind.set('scrap')">Scrapped</button>
        </div>
        <erp-form-field label="Date" [required]="true" hint="It is depreciated up to and including this day."><erp-input type="date" [(value)]="date" ariaLabel="Disposal date" /></erp-form-field>
        @if (kind() === 'sale') {
          <erp-form-field label="Sold for" [required]="true"><erp-decimal-input [(value)]="proceeds" [precision]="2" ariaLabel="Sold for" /></erp-form-field>
          <erp-form-field label="Money went to" [required]="true"><erp-select [options]="accounts()" [value]="account()" (valueChange)="account.set($event)" ariaLabel="Money went to" /></erp-form-field>
        }
        <erp-form-field label="Note"><erp-input [(value)]="note" placeholder="Buyer or reason" ariaLabel="Disposal note" /></erp-form-field>
        @if (figures.error(); as err) {
          <erp-problem-note [problem]="err" />
        } @else if (figures.data(); as f) {
          <dl class="totals" [class.old]="figures.loading()">
            <dt>Cost</dt><dd>{{ f.cost | money }}</dd>
            <dt>Depreciation to charge now</dt><dd>{{ f.depreciation | money }}</dd>
            <dt>Depreciation in all</dt><dd>{{ f.accumulated | money }}</dd>
            <dt>Book value that day</dt><dd>{{ f.book_value | money }}</dd>
            <dt class="grand">{{ result().label }}</dt><dd class="grand" [class.neg]="result().loss">{{ result().amount | money }}</dd>
          </dl>
        } @else {
          <erp-skeleton [lines]="4" height="18px" />
        }
        @if (problem(); as msg) {
          <div class="note note-danger" role="alert">{{ msg }}</div>
        }
        <p class="muted">This cannot be undone. The asset leaves the books and depreciation stops.</p>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        <button erp-button variant="danger" type="button" [disabled]="!!figures.error() || !figures.data()" [loading]="submit.saving()" (click)="save()">{{ kind() === 'sale' ? 'Sell asset' : 'Scrap asset' }}</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .seg {
      justify-self: start;
    }
    .old {
      opacity: 0.6;
    }
    .neg {
      color: var(--danger);
    }
    p {
      margin: 0;
      font-size: 12.5px;
    }
  `,
})
export class AssetDisposalComponent {
  private readonly api = inject(AssetsApi);
  private readonly accountsApi = inject(AccountsApi);
  private readonly toast = inject(ToastService);
  readonly asset = input.required<Asset>();
  readonly visible = model(false);
  readonly done = output<Asset>();

  protected readonly kind = signal<'sale' | 'scrap'>('sale');
  protected readonly date = signal(today());
  protected readonly proceeds = signal('');
  protected readonly account = signal<string | null>(null);
  protected readonly note = signal('');
  protected readonly problem = signal<string | null>(null);
  protected readonly submit = submitState();
  protected readonly figures = loadState<DisposalFigures>();
  private readonly money = signal<MoneyAccount[]>([]);
  protected readonly accounts = computed(() => paidFromOptions(this.money()));
  /** Money received less what it was still worth. */
  protected readonly result = computed(() => {
    const gain = sub(this.kind() === 'sale' ? this.proceeds() : '0', this.figures.data()?.book_value ?? '0');
    return { loss: gain.lt(0), amount: gain.abs().toFixed(2), label: gain.lt(0) ? 'Loss' : gain.gt(0) ? 'Gain' : 'No gain or loss' };
  });

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      untracked(() => {
        this.submit.reset();
        this.problem.set(null);
        this.proceeds.set('');
        this.note.set('');
        this.date.set(today());
        this.accountsApi.moneyAccounts().subscribe({
          next: (m) => {
            this.money.set(m);
            this.account.set(this.accounts()[0]?.value ?? null);
          },
          error: () => undefined,
        });
      });
    });
    effect(() => {
      const date = this.date();
      if (this.visible() && date) untracked(() => this.figures.run(this.api.disposal(this.asset().id, date)));
    });
  }

  protected save(): void {
    const sale = this.kind() === 'sale';
    const msg = !this.date() ? 'Enter the date.' : sale && !dec(this.proceeds()).gt(0) ? 'Enter what it was sold for, or choose Scrapped.' : sale && !this.account() ? 'Choose where the money went.' : null;
    this.problem.set(msg);
    if (msg) return;
    const body = { kind: this.kind(), date: this.date(), note: this.note().trim(), ...(sale ? { proceeds: this.proceeds(), account_id: this.account() } : {}) };
    this.submit.run(
      (key) => this.api.dispose(this.asset().id, body, key),
      (a) => {
        this.visible.set(false);
        this.toast.success(`${a.code} ${sale ? 'sold' : 'scrapped'}`, gainText(a.gain));
        this.done.emit(a);
      },
    );
  }
}
