import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import { BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { formatMoney } from '../../shared/util/decimal';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { LINKS } from '../reports/link-style';
import { AssetDisposalComponent } from './asset-disposal';
import { AssetFormComponent } from './asset-form';
import { ASSET_STATUS, Asset, AssetEvent, AssetsApi, gainText, methodText, monthText } from './assets.api';

/** One asset: what it cost, what it is worth now, where it is, and everything posted for it. */
@Component({
  selector: 'erp-asset-detail-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MoneyPipe, BadgeComponent, ButtonComponent, CardComponent, DialogComponent, ErrorStateComponent, FactsComponent, FormFieldComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent, AssetDisposalComponent, AssetFormComponent],
  template: `
    @if (state.error(); as err) {
      <erp-page-header title="Asset" back="/accounts/assets" backLabel="Asset register" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!state.data()) {
      <erp-page-header title="Asset" back="/accounts/assets" backLabel="Asset register" />
      <erp-card><erp-skeleton [lines]="6" height="24px" /></erp-card>
    } @else {
      @let a = state.data()!;
      <erp-page-header [title]="a.name" [subtitle]="a.code + ' · ' + a.category_name" back="/accounts/assets" backLabel="Asset register">
        <erp-badge header-badge [tone]="badge().tone">{{ badge().label }}</erp-badge>
        @if (canCancel()) {
          <button erp-button type="button" (click)="cancelOpen.set(true)">Cancel asset</button>
        }
        @if (canEdit && a.status !== 'cancelled') {
          <button erp-button type="button" (click)="editing.set(true)">Edit</button>
        }
        @if (a.status === 'draft' && canPost) {
          <button erp-button variant="primary" type="button" [loading]="posting.saving()" (click)="post()">Post asset</button>
        }
        @if (a.status === 'active' && canPost) {
          <button erp-button variant="primary" type="button" (click)="disposing.set(true)">Sell or scrap</button>
        }
      </erp-page-header>
      <div class="kpis">
        <div><b>{{ a.cost | money }}</b><span>Cost</span></div>
        <div><b>{{ a.accumulated | money }}</b><span>Depreciation{{ a.depreciated_to ? ' up to ' + monthText(a.depreciated_to) : ' so far' }}</span></div>
        <div><b>{{ a.book_value | money }}</b><span>Book value</span></div>
        @if (a.status === 'disposed') {
          <div [class.bad]="a.gain.startsWith('-')"><b>{{ a.gain | money }}</b><span>{{ a.gain.startsWith('-') ? 'Loss' : 'Gain' }} on {{ a.disposal_kind === 'sale' ? 'the sale' : 'scrapping' }}</span></div>
        }
      </div>
      <div class="doc-stack">
        <erp-problem-note [problem]="posting.problem()" />
        @switch (a.status) {
          @case ('draft') {
            <div class="note note-info">A draft: nothing is in the books and it is not depreciated until it is posted.</div>
          }
          @case ('cancelled') {
            <div class="note note-danger">Cancelled{{ a.cancel_reason ? ': ' + a.cancel_reason : '' }}.</div>
          }
          @case ('disposed') {
            <div class="note note-info">{{ a.disposal_kind === 'sale' ? 'Sold for ' + fmt(a.proceeds) : 'Scrapped' }} on {{ a.disposed_on }}. {{ gainText(a.gain) }}.{{ a.disposal_note ? ' ' + a.disposal_note : '' }}</div>
          }
        }
        <div class="doc-split">
          <erp-card title="History" subtitle="Everything posted for this asset" [flush]="true">
            @if (a.history?.length) {
              <div class="scroll">
                <table class="erp-table">
                  <thead>
                    <tr><th>Date</th><th>What</th><th class="num">Amount</th><th class="num">Book value</th><th>Journal</th></tr>
                  </thead>
                  <tbody>
                    @for (e of a.history; track $index) {
                      <tr>
                        <td class="day">{{ e.date }}</td>
                        <td>{{ eventText(e) }}</td>
                        <td class="num">{{ e.amount | money }}</td>
                        <td class="num">{{ e.book_value | money }}</td>
                        <td>
                          @if (e.journal_id && canJournal) {
                            <a [routerLink]="['/accounts/journals', e.journal_id]">{{ e.journal_no }}</a>
                          } @else {
                            {{ e.journal_no }}
                          }
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else {
              <p class="none muted">Nothing is posted yet.</p>
            }
          </erp-card>
          <div class="doc-stack">
            <erp-card title="Details"><erp-facts [facts]="facts()" /></erp-card>
            <erp-card title="Where it is"><erp-facts [facts]="place()" /></erp-card>
          </div>
        </div>
      </div>
      <erp-asset-form [asset]="a" [(visible)]="editing" (saved)="state.set($event)" />
      @if (a.status === 'active' && canPost) {
        <erp-asset-disposal [asset]="a" [(visible)]="disposing" (done)="state.set($event)" />
      }
    }

    <erp-dialog title="Cancel this asset?" [(visible)]="cancelOpen">
      <p class="muted">For an asset added by mistake. What was posted for it is reversed; the number stays, marked as cancelled.</p>
      <erp-problem-note [problem]="cancelling.problem()" />
      <erp-form-field label="Reason" [required]="true"><erp-input [(value)]="reason" ariaLabel="Reason" /></erp-form-field>
      <div dialog-footer>
        <button erp-button type="button" (click)="cancelOpen.set(false)">Go back</button>
        <button erp-button variant="danger" type="button" [disabled]="!reason().trim()" [loading]="cancelling.saving()" (click)="cancel()">Cancel asset</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .scroll {
      overflow-x: auto;
    }
    .day {
      white-space: nowrap;
    }
    .none {
      margin: 0;
      padding: 16px 18px;
    }
  `,
  ],
})
export class AssetDetailPage {
  private readonly api = inject(AssetsApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  readonly id = input.required<string>();

  protected readonly canEdit = this.auth.can('acct.fixed_asset.edit');
  protected readonly canPost = this.auth.can('acct.fixed_asset.post');
  protected readonly canJournal = this.auth.can('acct.journal.view');
  protected readonly state = loadState<Asset>();
  protected readonly posting = submitState();
  protected readonly cancelling = submitState();
  protected readonly editing = signal(false);
  protected readonly disposing = signal(false);
  protected readonly cancelOpen = signal(false);
  protected readonly reason = signal('');
  protected readonly gainText = gainText;
  protected readonly monthText = monthText;
  protected readonly fmt = formatMoney;

  protected readonly badge = computed(() => ASSET_STATUS[this.state.data()?.status ?? ''] ?? { label: '', tone: 'neutral' as const });
  /** Offered only while it can work: after a depreciation run the runs have to be undone first. */
  protected readonly canCancel = computed(() => {
    const a = this.state.data();
    return !!a && this.auth.can('acct.fixed_asset.cancel') && (a.status === 'draft' || (a.status === 'active' && !a.history?.some((e) => e.kind === 'depreciation')));
  });

  protected readonly facts = computed<[string, string][]>(() => {
    const a = this.state.data();
    if (!a) return [];
    const got = a.acquisition === 'paid' ? `Paid from ${a.paid_from}` : a.acquisition === 'credit' ? `On credit from ${a.vendor_name}` : `Opening balance at ${a.opening_date}`;
    const facts: [string, string][] = [['Bought on', a.purchase_date], ['In use from', a.in_service_date], ['How you got it', got], ['Depreciation', methodText(a)]];
    if (+a.salvage) facts.push(['Value at the end', formatMoney(a.salvage)]);
    if (+a.opening_accumulated) facts.push(['Depreciation before opening', formatMoney(a.opening_accumulated)]);
    return facts;
  });
  protected readonly place = computed<[string, string][]>(() => {
    const a = this.state.data();
    if (!a) return [];
    const facts: [string, string][] = [['Branch', a.branch_name], ['Warehouse or site', a.warehouse_name], ['Used by', a.custodian], ['Tag', a.tag], ['Serial number', a.serial_no]];
    if (a.project_name) facts.push(['Project', a.project_name]);
    if (a.notes) facts.push(['Note', a.notes]);
    return facts;
  });

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.get(this.id()));
  }

  protected eventText(e: AssetEvent): string {
    switch (e.kind) {
      case 'acquired':
        return this.state.data()?.acquisition === 'opening' ? 'Opening balance' : 'Bought';
      case 'depreciation':
        return `Depreciation ${monthText(e.month)}${e.run_no ? ` · ${e.run_no}` : ''}`;
      case 'disposed':
        return this.state.data()?.disposal_kind === 'sale' ? 'Sold' : 'Scrapped';
      default:
        return 'Cancelled';
    }
  }

  protected post(): void {
    this.posting.run(
      (key) => this.api.post(this.id(), key),
      (a) => {
        this.state.set(a);
        this.toast.success(`${a.code} posted`);
      },
    );
  }

  protected cancel(): void {
    this.cancelling.run(
      () => this.api.cancel(this.id(), this.reason().trim()),
      (a) => {
        this.cancelOpen.set(false);
        this.reason.set('');
        this.state.set(a);
        this.toast.success(`${a.code} cancelled`);
      },
    );
  }
}
