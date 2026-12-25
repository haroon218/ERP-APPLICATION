import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { ContextStore } from '../../core/context/context.store';
import { BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent } from '../../shared/ui';
import { csvName, saveText } from '../../shared/util/download';
import { loadState, today } from '../../shared/util/load';
import { printTable } from '../reports/print-table';
import { AssetRegister, AssetsApi, registerSheets } from './assets.api';
import { SheetComponent, sheetCsv, sheetPrint } from './sheet';

/** Asset register as at a day: cost, depreciation and book value by category, next to the ledger accounts they must agree with. */
@Component({
  selector: 'erp-asset-register-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BadgeComponent, ButtonComponent, CardComponent, EmptyStateComponent, ErrorStateComponent, IconComponent, InputComponent, PageHeaderComponent, SkeletonComponent, SheetComponent],
  template: `
    <erp-page-header title="Register report" subtitle="What every asset cost and was worth on a day, checked against the ledger" back="/accounts/assets" backLabel="Asset register">
      <button erp-button type="button" [disabled]="!rows()" (click)="print()"><erp-icon name="print" [size]="16" /> Print</button>
      <button erp-button type="button" [disabled]="!rows()" (click)="download()"><erp-icon name="download" [size]="16" /> Download</button>
    </erp-page-header>
    <div class="doc-stack">
      <erp-card [flush]="true">
        <div class="toolbar">
          <erp-input type="date" [(value)]="asOf" ariaLabel="As at" />
          @if (rows()) {
            <span class="end"><erp-badge [tone]="state.data()!.agrees ? 'success' : 'danger'">{{ state.data()!.agrees ? 'Agrees with the ledger' : 'Does not agree with the ledger' }}</erp-badge></span>
          }
        </div>
        @if (state.error(); as err) {
          <erp-error-state [problem]="err" (retry)="load()" />
        } @else if (!state.data()) {
          <div class="pad"><erp-skeleton [lines]="8" height="26px" /></div>
        } @else if (!rows()) {
          <erp-empty-state title="No assets on this day" message="Choose a later day, or add the assets the business owns." />
        } @else {
          <erp-sheet [sheet]="sheets()[0]" />
        }
      </erp-card>
      @if (state.data()?.accounts?.length) {
        <erp-card title="Against the books" subtitle="An asset posted by hand in a journal shows here as a difference." [flush]="true">
          <erp-sheet [sheet]="sheets()[1]" />
        </erp-card>
      }
    </div>
  `,
  styles: `
    .pad {
      padding: 18px;
    }
  `,
})
export class AssetRegisterPage {
  private readonly api = inject(AssetsApi);
  private readonly ctx = inject(ContextStore);
  protected readonly asOf = signal(today());
  protected readonly state = loadState<AssetRegister>();
  protected readonly rows = computed(() => (this.state.data()?.categories ?? []).length > 0);
  protected readonly sheets = computed(() => (this.state.data() ? registerSheets(this.state.data()!) : []));

  constructor() {
    effect(() => {
      this.ctx.companyId();
      if (this.asOf()) this.load();
    });
  }

  protected load(): void {
    this.state.run(this.api.register(this.asOf()));
  }
  protected download(): void {
    saveText(csvName('Asset register', this.asOf()), sheetCsv(this.sheets()));
  }
  protected print(): void {
    printTable(sheetPrint(this.sheets().slice(0, 1), 'Asset register', `As at ${this.asOf()}`, this.ctx.company()?.name ?? ''));
  }
}
