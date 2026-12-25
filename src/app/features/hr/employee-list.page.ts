import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { Subject, catchError, debounceTime, of } from 'rxjs';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { loadState, today } from '../../shared/util/load';
import { statusLabel } from '../../shared/util/status';
import { CONTRACT_TYPES, Employee, HrApi, HrSetupApi, OrgUnit, employeeTone, idOrNone } from './hr.api';

const contractLabel = (v: string): string => CONTRACT_TYPES.find((x) => x.value === v)?.label ?? v;

/** Employees: head count, search by name or number, filter by department and status; a row opens the employee. */
@Component({
  selector: 'erp-employee-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, SelectComponent, DataGridComponent],
  template: `
    <erp-page-header title="Employees" subtitle="Staff records for attendance, leave and payroll">
      @if (canCreate) {
        <a erp-button variant="primary" routerLink="/people/employees/new">New employee <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <div class="kpis">
      <div><b>{{ stats().active }}</b><span>Working now</span></div>
      <div><b>{{ stats().joined }}</b><span>Joined this month</span></div>
      <div [class.warn]="stats().notice"><b>{{ stats().notice }}</b><span>Leaving</span></div>
      <div [class.warn]="stats().unpaid"><b>{{ stats().unpaid }}</b><span>Not on payroll</span></div>
    </div>
    <erp-card [flush]="true">
      <div class="toolbar">
        <erp-input class="search" type="search" [value]="search()" (valueChange)="typed.next($event)" placeholder="Name or employee number" ariaLabel="Search employees" />
        <erp-select class="filter" [options]="deptOptions()" [(value)]="department" [clearable]="true" placeholder="All departments" ariaLabel="Department" />
        <erp-select class="filter" [options]="statuses" [(value)]="status" [clearable]="true" placeholder="Any status" ariaLabel="Status" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [emptyTitle]="filtered() ? 'No employee matches' : 'No employees yet'"
        [emptyMessage]="filtered() ? 'Change the search or the filters.' : 'Add the first employee to start tracking attendance and pay.'"
        (retry)="load()"
        (rowClick)="open($event)"
      >
        @if (canCreate && !filtered()) {
          <a grid-empty-action erp-button variant="primary" routerLink="/people/employees/new">New employee</a>
        }
      </erp-data-grid>
    </erp-card>
  `,
})
export class EmployeeListPage {
  private readonly api = inject(HrApi);
  private readonly setup = inject(HrSetupApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canCreate = inject(AuthStore).can('hr.employee.create');
  protected readonly typed = new Subject<string>();
  protected readonly search = signal('');
  protected readonly department = signal<string | null>(null);
  protected readonly status = signal<string | null>(null);
  protected readonly statuses = ['active', 'on_notice', 'exited'].map((v) => ({ value: v, label: statusLabel(v) }));
  protected readonly list = loadState<Employee[]>();
  /** Everyone of the company, whatever the search: the figures at the top. */
  private readonly everyone = signal<Employee[]>([]);
  private readonly departments = signal<OrgUnit[]>([]);
  private readonly designations = signal<OrgUnit[]>([]);
  protected readonly deptOptions = computed(() => this.departments().map((d) => ({ value: d.id, label: d.name })));
  protected readonly filtered = computed(() => !!(this.search() || this.department() || this.status()));
  protected readonly rows = computed(() =>
    (this.list.data() ?? []).filter((e) => (!this.department() || e.department_id === this.department()) && (!this.status() || e.status === this.status())),
  );
  protected readonly stats = computed(() => {
    const working = this.everyone().filter((e) => e.status === 'active' || e.status === 'on_notice');
    const month = today().slice(0, 7);
    return {
      active: working.length,
      joined: working.filter((e) => e.join_date.startsWith(month)).length,
      notice: working.filter((e) => e.status === 'on_notice').length,
      unpaid: working.filter((e) => !idOrNone(e.pay_group_id)).length,
    };
  });

  protected readonly columns: GridColumn<Employee>[] = [
    { field: 'name', header: 'Name' },
    { field: 'employee_no', header: 'Number', width: '130px' },
    { field: 'designation_id', header: 'Designation', format: (r) => nameIn(this.designations(), r.designation_id) },
    { field: 'department_id', header: 'Department', format: (r) => nameIn(this.departments(), r.department_id) },
    { field: 'phone', header: 'Phone', width: '140px' },
    { field: 'join_date', header: 'Joined', type: 'date', width: '110px' },
    { field: 'contract_type', header: 'Contract', width: '110px', format: (r) => contractLabel(r.contract_type) },
    { field: 'status', header: 'Status', type: 'badge', width: '110px', format: (r) => statusLabel(r.status), tone: (r) => employeeTone(r.status) },
  ];

  constructor() {
    const destroy = inject(DestroyRef);
    inject(ShortcutService).registerFor(destroy, [
      { combo: 'alt+n', description: 'New employee', handler: () => void (this.canCreate && this.router.navigate(['/people/employees/new'])) },
    ]);
    this.typed.pipe(debounceTime(250), takeUntilDestroyed(destroy)).subscribe((q) => this.search.set(q.trim()));
    effect(() => {
      this.ctx.companyId();
      this.setup.orgUnits('departments').pipe(catchError(() => of([]))).subscribe((d) => this.departments.set(d));
      this.setup.orgUnits('designations').pipe(catchError(() => of([]))).subscribe((d) => this.designations.set(d));
    });
    effect(() => {
      this.search();
      this.ctx.companyId();
      this.load();
    });
  }

  protected load(): void {
    const q = this.search();
    this.list.run(this.api.allEmployees(q), (all) => q || this.everyone.set(all));
  }

  protected open(e: Employee): void {
    void this.router.navigate(['/people/employees', e.id]);
  }
}

function nameIn(list: OrgUnit[], id: string): string {
  return list.find((u) => u.id === id)?.name ?? '';
}
