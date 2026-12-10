import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { debounceTime, Subject } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthStore } from '../../core/auth/auth.store';
import { ContextStore } from '../../core/context/context.store';
import { ShortcutService } from '../../core/shortcuts/shortcut.service';
import { ButtonComponent, CardComponent, InputComponent, PageHeaderComponent } from '../../shared/ui';
import { DataGridComponent, GridColumn } from '../../shared/ui/data-grid';
import { listState } from '../../shared/util/load';
import { statusLabel, statusTone } from '../../shared/util/status';
import { CONTRACT_TYPES, Employee, HrApi, PAY_TYPES } from './hr.api';

const labelOf = (list: { value: string; label: string }[], v: string): string => list.find((x) => x.value === v)?.label ?? v;

/** Employees: search by name or number; a row opens the employee. */
@Component({
  selector: 'erp-employee-list-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ButtonComponent, CardComponent, InputComponent, PageHeaderComponent, DataGridComponent],
  template: `
    <erp-page-header title="Employees" subtitle="Staff records for attendance, leave and payroll">
      <a erp-button routerLink="/people/attendance">Attendance</a>
      <a erp-button routerLink="/people/leave">Leave</a>
      @if (canCreate) {
        <a erp-button variant="primary" routerLink="/people/employees/new">New employee <kbd>Alt N</kbd></a>
      }
    </erp-page-header>
    <erp-card [flush]="true">
      <div class="bar">
        <erp-input type="search" [value]="search()" (valueChange)="typed.next($event)" placeholder="Name or employee number" ariaLabel="Search employees" />
      </div>
      <erp-data-grid
        [columns]="columns"
        [rows]="list.rows()"
        [loading]="list.loading()"
        [error]="list.error()"
        [hasMore]="list.hasMore()"
        emptyTitle="No employees"
        emptyMessage="Add the first employee to start tracking attendance and pay."
        (loadMore)="list.more()"
        (retry)="list.reload()"
        (rowClick)="open($event)"
      />
    </erp-card>
  `,
  styles: `
    .bar {
      padding: var(--sp-3);
      max-width: 360px;
    }
  `,
})
export class EmployeeListPage {
  private readonly api = inject(HrApi);
  private readonly router = inject(Router);
  private readonly ctx = inject(ContextStore);
  protected readonly canCreate = inject(AuthStore).can('hr.employee.create');
  protected readonly typed = new Subject<string>();
  protected readonly search = signal('');
  protected readonly list = listState<Employee>((cursor) => this.api.employees(this.search(), cursor));

  protected readonly columns: GridColumn<Employee>[] = [
    { field: 'employee_no', header: 'No.', width: '110px' },
    { field: 'name', header: 'Name' },
    { field: 'phone', header: 'Phone' },
    { field: 'join_date', header: 'Joined', type: 'date', width: '110px' },
    { field: 'contract_type', header: 'Contract', format: (r) => labelOf(CONTRACT_TYPES, r.contract_type) },
    { field: 'pay_type', header: 'Paid', format: (r) => labelOf(PAY_TYPES, r.pay_type) },
    { field: 'status', header: 'Status', type: 'badge', format: (r) => statusLabel(r.status), tone: (r) => (r.status === 'active' ? 'success' : statusTone(r.status)) },
  ];

  constructor() {
    const destroy = inject(DestroyRef);
    inject(ShortcutService).registerFor(destroy, [
      { combo: 'alt+n', description: 'New employee', handler: () => void this.router.navigate(['/people/employees/new']) },
    ]);
    this.typed.pipe(debounceTime(250), takeUntilDestroyed(destroy)).subscribe((q) => this.search.set(q.trim()));
    effect(() => {
      this.search();
      this.ctx.companyId();
      this.list.reload();
    });
  }

  protected open(e: Employee): void {
    void this.router.navigate(['/people/employees', e.id]);
  }
}
