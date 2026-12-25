import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ToastService } from '../../core/notify/toast.service';
import { AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent } from '../../shared/ui';
import { loadState } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { accountCode, accountSearch, accountText } from './account-pick';
import { AccountRole, AccountRow, LedgerApi } from './ledger.api';
import { ROLE_GROUPS, RoleInfo, roleInfo } from './roles';
import { LINKS } from '../reports/link-style';

export interface PostingRow extends RoleInfo {
  account: AccountRole;
}

/** The posting accounts in use: grouped, without those of modules the company does not have, found by any word. */
export function postingGroups(roles: AccountRole[], can: (p: string) => boolean, q: string): { title: string; rows: PostingRow[] }[] {
  const by = new Map(roles.map((r) => [r.role, r]));
  const s = q.trim().toLowerCase();
  const known = ROLE_GROUPS.map((g) => ({
    title: g.title,
    rows: g.roles.filter((r) => by.has(r.role) && (!r.need || r.need.some(can))).map((r) => ({ ...r, account: by.get(r.role)! })),
  }));
  // A role this screen has no words for yet still shows, so nothing posts unseen.
  const other = roles.filter((r) => !roleInfo(r.role)).map((r) => ({ role: r.role, label: r.role.replace(/_/g, ' '), help: '', type: 'asset' as const, account: r }));
  return [...known, { title: 'Other', rows: other }]
    .map((g) => ({ ...g, rows: g.rows.filter((r) => !s || [r.label, r.help, r.account.account_name, r.account.account_code].some((v) => v.toLowerCase().includes(s))) }))
    .filter((g) => g.rows.length);
}

/** Accounts → Posting accounts: which account each automatic posting uses, and changing it. */
@Component({
  selector: 'erp-posting-accounts-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, AutocompleteComponent, ButtonComponent, CardComponent, DialogComponent, EmptyStateComponent, ErrorStateComponent, FormFieldComponent, IconComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent, SkeletonComponent],
  template: `
    <erp-page-header title="Posting accounts" subtitle="The account each automatic posting uses. A change applies to postings from now on; older ones stay." back="/accounts/chart" backLabel="Chart of accounts" />
    @if (roles.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!roles.data()) {
      <erp-card><erp-skeleton [lines]="10" height="28px" /></erp-card>
    } @else {
      <div class="find"><erp-input type="search" [(value)]="q" placeholder="Find: sales, cash, 4100…" ariaLabel="Search posting accounts" /></div>
      <div class="doc-stack">
        @for (g of groups(); track g.title) {
          <erp-card [title]="g.title" [flush]="true">
            <ul>
              @for (r of g.rows; track r.role) {
                <li>
                  <span class="what"><b>{{ r.label }}</b><small>{{ r.help }}</small></span>
                  <span class="acct"><span class="code">{{ r.account.account_code }}</span> {{ r.account.account_name }}</span>
                  <span class="act">
                    @if (canEdit) {
                      <button erp-button size="sm" variant="ghost" type="button" (click)="ask(r)" [attr.aria-label]="'Change the account of ' + r.label">Change</button>
                    }
                  </span>
                </li>
              }
            </ul>
          </erp-card>
        } @empty {
          <erp-card><erp-empty-state title="Nothing matches" message="Try another word or an account code." /></erp-card>
        }
      </div>
    }

    <erp-dialog [title]="edit()?.label ?? ''" [(visible)]="open" [side]="true" width="440px">
      @if (edit(); as r) {
        <div class="form">
          <erp-problem-note [problem]="submit.problem()" />
          <p class="muted">{{ r.help }}. Now posted to {{ r.account.account_code }} {{ r.account.account_name }}.</p>
          @if (r.fixed) {
            <div class="note note-info"><span><erp-icon name="lock" [size]="14" /> Documents must agree with this account, so it can only change while it has no postings.</span></div>
          }
          <erp-form-field label="Post to" [required]="true" [hint]="'Any active ' + r.type + ' account.'">
            <erp-autocomplete [search]="search" [display]="accountText" [detail]="accountCode" [(selected)]="pick" placeholder="Name or code" ariaLabel="New posting account" />
          </erp-form-field>
          <erp-form-field label="Reason" hint="Kept in the audit trail."><erp-input [(value)]="reason" ariaLabel="Reason of the change" /></erp-form-field>
          <a routerLink="/accounts/chart">Add an account to the chart first</a>
        </div>
      }
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Close</button>
        <button erp-button variant="primary" type="button" [disabled]="!pick() || pick()!.id === edit()?.account?.account_id" [loading]="submit.saving()" (click)="save()">Use this account</button>
      </div>
    </erp-dialog>
  `,
  styles: [
    LINKS,
    `
    .find {
      max-width: 340px;
      margin-block-end: var(--sp-4);
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 84px;
      align-items: center;
      gap: var(--sp-3);
      padding: 9px 18px;
      border-block-end: 1px solid var(--border);
    }
    li:last-child {
      border: 0;
    }
    .what {
      display: grid;
    }
    b {
      font-weight: 550;
    }
    small {
      color: var(--text-muted);
      font-size: 12.5px;
    }
    .code {
      display: inline-block;
      min-width: 46px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }
    .act {
      text-align: end;
    }
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .form p {
      margin: 0;
    }
    @media (max-width: 640px) {
      li {
        grid-template-columns: minmax(0, 1fr) auto;
      }
      .acct {
        grid-row: 2;
      }
    }
  `,
  ],
})
export class PostingAccountsPage {
  private readonly api = inject(LedgerApi);
  private readonly toast = inject(ToastService);
  private readonly ctx = inject(ContextStore);
  private readonly auth = inject(AuthStore);
  protected readonly accountText = accountText;
  protected readonly accountCode = accountCode;
  protected readonly canEdit = this.auth.can('acct.account.edit');

  protected readonly roles = loadState<AccountRole[]>();
  private readonly chart = loadState<AccountRow[]>([]);
  protected readonly q = signal('');
  protected readonly groups = computed(() => postingGroups(this.roles.data() ?? [], (p) => this.auth.can(p), this.q()));

  protected readonly open = signal(false);
  protected readonly edit = signal<PostingRow | null>(null);
  protected readonly pick = signal<AccountRow | null>(null);
  protected readonly reason = signal('');
  protected readonly submit = submitState();
  protected readonly search = accountSearch(() => (this.chart.data() ?? []).filter((a) => a.is_active && !a.is_group && a.type === this.edit()?.type));

  constructor() {
    if (this.canEdit) this.chart.run(this.api.chart(false));
    effect(() => {
      this.ctx.companyId();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    this.roles.run(this.api.roles());
  }

  protected ask(r: PostingRow): void {
    this.edit.set(r);
    this.pick.set(null);
    this.reason.set('');
    this.submit.reset();
    this.open.set(true);
  }

  protected save(): void {
    const r = this.edit()!;
    this.submit.run(
      () => this.api.saveRole(r.role, this.pick()!.id, this.reason().trim()),
      (a) => {
        this.open.set(false);
        this.toast.success(`${r.label} now posts to ${a.account_name}`);
        this.load();
      },
    );
  }
}
