import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthStore, BranchRef, CompanyAccess } from '../auth/auth.store';
import { ApiClient } from '../http/api-client';

const COMPANY_KEY = 'erp.company';
const BRANCH_KEY = 'erp.branch';

/**
 * Which company and branch the user is working in. The company is sent as X-Company-Id on every
 * API call (the API requires it on company data); the branch as X-Branch-Id.
 */
@Injectable({ providedIn: 'root' })
export class ContextStore {
  private readonly auth = inject(AuthStore);
  private readonly api = inject(ApiClient);

  private readonly chosenCompany = signal<string | null>(localStorage.getItem(COMPANY_KEY));
  private readonly chosenBranch = signal<string | null>(localStorage.getItem(BRANCH_KEY));
  /** Branches loaded from GET /branches, for the company they belong to. */
  private readonly loaded = signal<{ companyId: string; list: BranchRef[] } | null>(null);
  private loadingFor: string | null = null;

  readonly companies = computed<CompanyAccess[]>(() => this.auth.me()?.companies ?? []);

  /** The chosen company if the user still has access to it, else the first one. */
  readonly company = computed<CompanyAccess | null>(() => {
    const list = this.companies();
    return list.find((c) => c.id === this.chosenCompany()) ?? list[0] ?? null;
  });

  readonly companyId = computed(() => this.company()?.id ?? null);
  readonly currency = computed(() => this.company()?.base_currency ?? 'PKR');
  /** The company's trade (e.g. pharmacy), for screens that add trade-specific fields. */
  readonly industry = computed(() => this.company()?.industry_family || this.company()?.industry_template || '');

  /** Active branches of the company that the user's scope allows. */
  readonly branches = computed<BranchRef[]>(() => {
    const company = this.company();
    if (!company) return [];
    const loaded = this.loaded();
    const all = company.branches ?? (loaded?.companyId === company.id ? loaded.list : []);
    const scope = this.auth.me()?.scope;
    const allowed = scope && !scope.all_branches ? new Set(scope.branch_ids ?? []) : null;
    return all.filter((b) => b.is_active !== false && (!allowed || allowed.has(b.id)));
  });

  readonly branch = computed(() => {
    const list = this.branches();
    return list.find((b) => b.id === this.chosenBranch()) ?? list[0] ?? null;
  });

  readonly branchId = computed(() => this.branch()?.id ?? null);

  constructor() {
    effect(() => {
      const id = this.companyId();
      if (id) localStorage.setItem(COMPANY_KEY, id);
    });
    effect(() => {
      const id = this.branchId();
      if (id) localStorage.setItem(BRANCH_KEY, id);
    });
  }

  setCompany(id: string): void {
    if (this.companies().some((c) => c.id === id)) {
      const changed = id !== this.companyId();
      this.chosenCompany.set(id);
      this.chosenBranch.set(null);
      // Permissions belong to a company (its roles, and the modules the platform switched on for
      // it): load them again for the new one. The interceptor already sends the new X-Company-Id.
      if (changed) this.auth.loadMe().subscribe({ error: () => undefined });
    }
  }

  setBranch(id: string): void {
    if (this.branches().some((b) => b.id === id)) this.chosenBranch.set(id);
  }

  /**
   * Loads the active company's branches from GET /branches (once per company). /auth/me does not
   * list branches. Without permission to view branches the list stays empty and no branch is sent.
   */
  loadBranches(): void {
    const company = this.company();
    if (!company || company.branches) return;
    if (this.loaded()?.companyId === company.id || this.loadingFor === company.id) return;
    this.loadingFor = company.id;
    this.api.list<BranchRef>('/branches', { limit: 200 }, { silent: true }).subscribe({
      next: (page) => this.loaded.set({ companyId: company.id, list: page.data }),
      error: () => this.loaded.set({ companyId: company.id, list: [] }),
      complete: () => (this.loadingFor = null),
    });
  }

  /** Loads the branches again, e.g. after one was added, renamed or closed in Settings. */
  reloadBranches(): void {
    this.loaded.set(null);
    this.loadingFor = null;
    this.loadBranches();
  }
}
