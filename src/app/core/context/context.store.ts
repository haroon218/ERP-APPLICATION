import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { AuthStore, CompanyAccess } from '../auth/auth.store';

const COMPANY_KEY = 'erp.company';
const BRANCH_KEY = 'erp.branch';

/** Which company and branch the user is working in. Sent as X-Company-Id / X-Branch-Id. */
@Injectable({ providedIn: 'root' })
export class ContextStore {
  private readonly auth = inject(AuthStore);

  private readonly chosenCompany = signal<string | null>(localStorage.getItem(COMPANY_KEY));
  private readonly chosenBranch = signal<string | null>(localStorage.getItem(BRANCH_KEY));

  readonly companies = computed<CompanyAccess[]>(() => this.auth.me()?.companies ?? []);

  /** The chosen company if the user still has access to it, else the first one. */
  readonly company = computed<CompanyAccess | null>(() => {
    const list = this.companies();
    return list.find((c) => c.id === this.chosenCompany()) ?? list[0] ?? null;
  });

  readonly companyId = computed(() => this.company()?.id ?? null);
  readonly currency = computed(() => this.company()?.base_currency ?? 'PKR');
  readonly branches = computed(() => this.company()?.branches ?? []);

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
      this.chosenCompany.set(id);
      this.chosenBranch.set(null);
    }
  }

  setBranch(id: string): void {
    if (this.branches().some((b) => b.id === id)) this.chosenBranch.set(id);
  }
}
