import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthStore } from '../../core/auth/auth.store';
import { toProblem } from '../../core/errors/problem';
import { ToastService } from '../../core/notify/toast.service';
import { MoneyPipe } from '../../shared/pipes/format.pipes';
import {
  AutocompleteComponent,
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DecimalInputComponent,
  DialogComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  SelectComponent,
  SkeletonComponent,
  TabsComponent,
} from '../../shared/ui';
import { dateOnly } from '../../shared/util/dates';
import { dec, toFixed } from '../../shared/util/decimal';
import { loadState, today } from '../../shared/util/load';
import { Employee, HrApi, employeeName, employeeNumber } from '../hr/hr.api';
import { PayCalendar, PayGroup, PayPeriod, PayrollApi } from './payroll.api';
import {
  ACCOUNT_ROLES,
  CALCS,
  COMPONENT_KINDS,
  FREQUENCIES,
  PK_PAYROLL,
  PayComponent,
  PaySetupApi,
  PreviewBody,
  PreviewResult,
  SlabRow,
  Structure,
  missingPayroll,
  salaryFields,
  slabTax,
  slabsProblem,
  taxYearOf,
} from './setup.api';

type Tab = 'components' | 'structures' | 'groups' | 'slabs';

interface SetupData {
  components: PayComponent[];
  structures: Structure[];
  groups: PayGroup[];
  starterSlabs: SlabRow[];
}

/** Body of a trial payslip: typed amounts of fixed components are values, those entered each month are inputs. */
export function previewBody(structureId: string, components: PayComponent[], fields: { code: string; value: string }[], employeeId: string | undefined, date: string): PreviewBody {
  const calc = new Map(components.map((c) => [c.code, c.calc]));
  const pick = (input: boolean): Record<string, string> => Object.fromEntries(fields.filter((f) => f.value !== '' && (calc.get(f.code) === 'input') === input).map((f) => [f.code, f.value]));
  return { structure_id: structureId, employee_id: employeeId, period_start: date || undefined, values: pick(false), inputs: pick(true) };
}

const label = (list: { value: string; label: string }[], v: string) => list.find((x) => x.value === v)?.label ?? v;

/**
 * Payroll → Setup: salary components (earnings, deductions, employer contributions) with their
 * formulas, salary structures that group them, pay groups (how often and in which country people are
 * paid) and the income tax slabs. One button adds a Pakistan starter set.
 */
@Component({
  selector: 'erp-payroll-setup-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    BadgeComponent,
    MoneyPipe,
    AutocompleteComponent,
    ButtonComponent,
    CardComponent,
    DecimalInputComponent,
    DialogComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    SelectComponent,
    SkeletonComponent,
    TabsComponent,
  ],
  template: `
    <erp-page-header title="Payroll setup" subtitle="Salary components, structures, pay groups and income tax slabs">
      @if (canComponent && starterLeft()) {
        <button erp-button type="button" [loading]="busy()" (click)="starter()">Add Pakistan payroll set</button>
      }
      @if (tab() === 'components' && canComponent) {<button erp-button variant="primary" type="button" (click)="openComponent()">Add component</button>}
      @if (tab() === 'structures' && canStructure) {<button erp-button variant="primary" type="button" (click)="openStructure()">Add structure</button>}
      @if (tab() === 'groups' && canStructure) {<button erp-button variant="primary" type="button" (click)="openGroup()">Add pay group</button>}
    </erp-page-header>
    <erp-tabs [tabs]="tabs" [active]="tab()" (activeChange)="tab.set($any($event))" />

    @if (data.error(); as err) {
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!data.data()) {
      <erp-card><erp-skeleton [lines]="6" height="28px" /></erp-card>
    } @else {
      @switch (tab()) {
        @case ('components') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">Formulas use other codes (BASIC, HRA), attendance (PAID_DAYS, LOP_DAYS, OT_PAY_HOURS) and slab() for income tax.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Salary components">
              <thead><tr><th>Code</th><th>Name</th><th>Kind</th><th>Worked out</th><th>Taxed</th><th>Posted to</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (x of d().components; track x.id) {
                  <tr>
                    <td><strong>{{ x.code }}</strong></td><td>{{ x.name }} @if (!x.is_active) {<erp-badge tone="neutral">Off</erp-badge>}</td><td>{{ kindLabel(x.kind) }}</td>
                    <td>@if (x.calc === 'formula') {<code [title]="x.formula">{{ x.formula }}</code>} @else {<span>{{ calcLabel(x.calc) }}</span>}</td>
                    <td>{{ x.taxable ? 'Yes' : '' }}</td><td>{{ roleLabel(x.account_role) }}</td>
                    <td class="act">@if (canEditComponent) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + x.name" (click)="openComponent(x)">Change</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="7" class="muted">No components yet. Add the Pakistan payroll set, or add each one.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
        @case ('structures') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">A structure is the list of components a group of employees is paid on: staff, workers, sales team.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Salary structures">
              <thead><tr><th>Code</th><th>Name</th><th>Components</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (s of d().structures; track s.id) {
                  <tr><td><strong>{{ s.code }}</strong></td><td>{{ s.name }}</td><td>{{ linesText(s) }}</td><td class="act">@if (canStructure) {<button erp-button size="sm" type="button" (click)="openPreview(s)">Try it</button>}</td></tr>
                } @empty {
                  <tr><td colspan="4" class="muted">No structures yet. Add components first, then group them in a structure.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
        @case ('groups') {
          <erp-card [flush]="true">
            <div class="toolbar">
              <span class="muted">Employees in a pay group are paid together on the same calendar. Put each employee in one on their record.</span>
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Pay groups">
              <thead><tr><th>Code</th><th>Name</th><th>Paid</th><th>Country</th><th>Tax year starts</th><th>Attendance</th><th class="num">Net rounded to</th><th><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                @for (g of d().groups; track g.id) {
                  <tr>
                    <td><strong>{{ g.code }}</strong></td><td>{{ g.name }} @if (!g.is_active) {<erp-badge tone="neutral">Off</erp-badge>}</td><td>{{ freqLabel(g.frequency) }}</td><td>{{ g.country }}</td>
                    <td>{{ monthName(g.tax_year_start_month) }}</td><td>{{ g.pay_without_attendance ? 'Not kept: full pay' : 'Kept: no punch is absent' }}</td><td class="num">{{ g.net_rounding === '0' ? 'Not rounded' : g.net_rounding }}</td><td class="act"><button erp-button size="sm" type="button" (click)="showPeriods(g)">Periods</button> @if (canEditStructure) {<button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Change ' + g.name" (click)="openGroup(g)">Change</button>}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="8" class="muted">No pay groups yet. Add one, then put employees in it on their record.</td></tr>
                }
              </tbody>
            </table>
            </div>
          </erp-card>
        }
        @case ('slabs') {
          <erp-card title="Income tax slabs">
            <div class="row start">
              <erp-form-field label="Country"><erp-input [(value)]="country" ariaLabel="Tax country" /></erp-form-field>
              <erp-form-field label="Tax year" hint="Named by the year it ends: July 2026 to June 2027 is 2027."><erp-input [(value)]="taxYear" ariaLabel="Tax year" /></erp-form-field>
              @if (slabs.data() && !slabs.data()!.length && country() === 'PK') {
                <button erp-button type="button" class="fill" (click)="useStarterSlabs()">Fill in the Finance Act 2026 slabs</button>
              }
            </div>
            <div class="scroll">
            <table class="erp-table" aria-label="Tax slabs">
              <thead><tr><th class="num">From</th><th class="num">To</th><th class="num">Fixed tax</th><th class="num">Rate % on the part above From</th><th></th></tr></thead>
              <tbody>
                @for (r of rows(); track $index; let i = $index) {
                  <tr>
                    <td><erp-decimal-input [value]="r.from_amount" (valueChange)="setRow(i, 'from_amount', $event)" [precision]="0" [compact]="true" [ariaLabel]="'From slab ' + (i + 1)" /></td>
                    <td><erp-decimal-input [value]="r.to_amount ?? ''" (valueChange)="setRow(i, 'to_amount', $event)" [precision]="0" [compact]="true" placeholder="and above" [ariaLabel]="'To slab ' + (i + 1)" /></td>
                    <td><erp-decimal-input [value]="r.fixed" (valueChange)="setRow(i, 'fixed', $event)" [precision]="0" [compact]="true" [ariaLabel]="'Fixed slab ' + (i + 1)" /></td>
                    <td><erp-decimal-input [value]="pct(r.rate)" (valueChange)="setRow(i, 'rate', fraction($event))" [precision]="2" [compact]="true" [ariaLabel]="'Rate slab ' + (i + 1)" /></td>
                    <td class="act"><button erp-button size="sm" variant="ghost" type="button" (click)="removeRow(i)">Remove</button></td>
                  </tr>
                } @empty {
                  <tr><td colspan="5" class="muted">{{ slabs.data() ? 'No slabs saved for this year: income tax works out to nothing.' : 'Loading...' }}</td></tr>
                }
              </tbody>
            </table>
            </div>
            <div class="row">
              <button erp-button size="sm" type="button" (click)="addRow()">Add slab</button>
              <span class="try">
                <erp-form-field label="Try a yearly income"><erp-decimal-input [(value)]="income" [precision]="0" ariaLabel="Yearly income" /></erp-form-field>
                <span>Tax a year: <strong>{{ tryTax() | money }}</strong> · a month: <strong>{{ tryMonthly() | money }}</strong></span>
              </span>
              <button erp-button variant="primary" type="button" [disabled]="!canSlabs" [loading]="busy()" (click)="saveSlabs()">Save slabs</button>
            </div>
            @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
            <p class="muted">Check the slabs against the FBR's published rates each July. Payroll uses the slabs of the tax year a pay period ends in.</p>
          </erp-card>
        }
      }
    }

    <erp-dialog [title]="compWas() ? 'Change ' + compWas()!.code : 'New salary component'" [side]="true" [(visible)]="compOpen" width="600px">
      <div class="grid">
        @if (!compWas()) {<erp-form-field label="Code" [required]="true" hint="Capitals, used in formulas."><erp-input [(value)]="cCode" ariaLabel="Component code" /></erp-form-field>}
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="cName" ariaLabel="Component name" /></erp-form-field>
        @if (!compWas()) {
          <erp-form-field label="Kind"><erp-select [options]="kinds" [value]="cKind()" (valueChange)="cKind.set($event ?? 'earning')" ariaLabel="Component kind" /></erp-form-field>
          <erp-form-field label="Worked out"><erp-select [options]="calcs" [value]="cCalc()" (valueChange)="cCalc.set($event ?? 'fixed')" ariaLabel="Calculation" /></erp-form-field>
        }
        <erp-form-field label="Posted to"><erp-select [options]="roles" [value]="cRole()" (valueChange)="cRole.set($event ?? 'salary_expense')" ariaLabel="Account" /></erp-form-field>
        <erp-form-field label="Order on the payslip"><erp-decimal-input [(value)]="cSort" [precision]="0" ariaLabel="Order" /></erp-form-field>
        <div class="line full"><span id="c-tax">Counts towards taxable income</span><button class="sw" type="button" role="switch" aria-labelledby="c-tax" [attr.aria-checked]="cTaxable()" (click)="cTaxable.set(!cTaxable())"><i></i></button></div>
        @if (compWas()) {
          <div class="line full"><span id="c-on">Used in payroll</span><button class="sw" type="button" role="switch" aria-labelledby="c-on" [attr.aria-checked]="cActive()" (click)="cActive.set(!cActive())"><i></i></button></div>
        }
      </div>
      @if (cCalc() === 'formula') {
        <erp-form-field label="Formula" [required]="true"><erp-input [(value)]="cFormula" ariaLabel="Formula" /></erp-form-field>
        <div class="row">
          <button erp-button size="sm" type="button" [loading]="checking()" (click)="check()">Check formula</button>
          @if (checked(); as r) {<span [class.err]="!r.valid">{{ r.valid ? 'Formula is fine. Uses: ' + (r.variables ?? []).join(', ') : r.error }}</span>}
        </div>
      }
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="compOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveComponent()">Save component</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog title="New salary structure" [side]="true" [(visible)]="structOpen" width="600px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="sCode" ariaLabel="Structure code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="sName" ariaLabel="Structure name" /></erp-form-field>
      </div>
      <table class="erp-table" aria-label="Structure components">
        <thead><tr><th></th><th>Component</th><th class="num">Default amount</th></tr></thead>
        <tbody>
          @for (x of activeComponents(); track x.id) {
            <tr>
              <td><input type="checkbox" [checked]="sPick()[x.code] !== undefined" (change)="toggleLine(x.code, $any($event.target).checked)" [attr.aria-label]="'Use ' + x.code" /></td>
              <td>{{ x.name }} <span class="muted">{{ x.code }} · {{ calcLabel(x.calc) }}</span></td>
              <td>@if (x.calc === 'fixed' && sPick()[x.code] !== undefined) {<erp-decimal-input [value]="sPick()[x.code]" (valueChange)="setLine(x.code, $event)" [compact]="true" [ariaLabel]="'Default ' + x.code" />}</td>
            </tr>
          }
        </tbody>
      </table>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="structOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveStructure()">Save structure</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="groupWas() ? 'Change ' + groupWas()!.name : 'New pay group'" [side]="true" [(visible)]="groupOpen" width="600px">
      <div class="grid">
        <erp-form-field label="Code" [required]="true"><erp-input [(value)]="gCode" ariaLabel="Pay group code" /></erp-form-field>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="gName" ariaLabel="Pay group name" /></erp-form-field>
        <erp-form-field label="Paid"><erp-select [options]="freqs" [value]="gFreq()" (valueChange)="gFreq.set($event ?? 'monthly')" ariaLabel="Frequency" /></erp-form-field>
        <erp-form-field label="Country" hint="Two letters, for the tax slabs."><erp-input [(value)]="gCountry" ariaLabel="Pay group country" /></erp-form-field>
        <erp-form-field label="Tax year starts in"><erp-select [options]="months" [value]="gStart()" (valueChange)="gStart.set($event ?? '7')" ariaLabel="Tax year start month" /></erp-form-field>
        <erp-form-field label="Round net pay to"><erp-decimal-input [(value)]="gRound" [precision]="0" ariaLabel="Net rounding" /></erp-form-field>
      </div>
      @if (gFreq() === 'monthly' || gFreq() === 'semi_monthly' || gFreq() === 'weekly' || gFreq() === 'biweekly') {
        <div class="grid">
          @if (gFreq() === 'monthly') {<erp-form-field label="Period starts on day" hint="1 is the calendar month; 26 runs to the 25th."><erp-decimal-input [(value)]="gStartDay" [precision]="0" ariaLabel="Period start day" /></erp-form-field>}
          @if (gFreq() === 'semi_monthly') {<erp-form-field label="First half ends on day"><erp-decimal-input [(value)]="gSplit" [precision]="0" ariaLabel="Split day" /></erp-form-field>}
          @if (gFreq() === 'weekly' || gFreq() === 'biweekly') {<erp-form-field label="A period starts on" hint="Any start date of a period."><erp-input type="date" [(value)]="gAnchor" ariaLabel="Period anchor" /></erp-form-field>}
          <erp-form-field label="Attendance closes (days before the end)"><erp-decimal-input [(value)]="gCutoff" [precision]="0" ariaLabel="Cutoff days" /></erp-form-field>
          <erp-form-field label="Paid (days after the end)"><erp-decimal-input [(value)]="gPayDay" [precision]="0" ariaLabel="Pay day offset" /></erp-form-field>
        </div>
      }
      <div class="line"><span id="g-att">Full pay without attendance</span><button class="sw" type="button" role="switch" aria-labelledby="g-att" [attr.aria-checked]="gNoAtt()" (click)="gNoAtt.set(!gNoAtt())"><i></i></button></div>
      <p class="muted">{{ gNoAtt() ? 'Only days marked absent or unpaid leave are cut.' : 'Staff punch in: a working day without a punch is unpaid.' }}</p>
      @if (groupWas()) {
        <div class="line"><span id="g-on">In use</span><button class="sw" type="button" role="switch" aria-labelledby="g-on" [attr.aria-checked]="gActive()" (click)="gActive.set(!gActive())"><i></i></button></div>
      }
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      <ng-container dialog-footer>
        <button erp-button type="button" (click)="groupOpen.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [loading]="busy()" (click)="saveGroup()">Save pay group</button>
      </ng-container>
    </erp-dialog>

    <erp-dialog [title]="'Try ' + (trying()?.name ?? '')" [side]="true" [visible]="!!trying()" (visibleChange)="$event || trying.set(null)" width="600px">
      <p class="muted intro">Works out one payslip without saving anything. Choose an employee to use their attendance, salary, loans and tax so far, or type amounts.</p>
      <div class="grid">
        @if (canSalary) {
          <erp-form-field label="Employee"><erp-autocomplete [search]="hr.searchEmployees" [display]="employeeName" [detail]="employeeNumber" [(selected)]="tryEmp" placeholder="Nobody: type amounts" ariaLabel="Try with employee" /></erp-form-field>
        }
        <erp-form-field label="Period that covers"><erp-input type="date" [(value)]="tryDate" ariaLabel="Try period" /></erp-form-field>
        @for (f of tryFields(); track f.code) {
          <erp-form-field [label]="f.name"><erp-decimal-input [value]="f.value" (valueChange)="setTry(f.code, $event)" [placeholder]="tryEmp() ? 'From the salary' : ''" [ariaLabel]="'Try ' + f.code" /></erp-form-field>
        }
      </div>
      <button erp-button variant="primary" type="button" [loading]="busy()" (click)="runPreview()">Work it out</button>
      @if (problem(); as msg) {<p class="err" role="alert">{{ msg }}</p>}
      @if (preview(); as v) {
        <div class="result" role="status">
          @for (e of v.errors ?? []; track $index) {<div class="note note-danger">{{ e.component ? e.component + ': ' : '' }}{{ e.message }}</div>}
          @if (v.slip; as slip) {
            <table class="erp-table" aria-label="Trial payslip">
              <tbody>
                @for (l of slip.lines ?? []; track l.code) {
                  <tr><td>{{ l.name }}</td><td class="muted">{{ kindLabel(l.kind) }}</td><td class="num">{{ l.kind === 'deduction' ? '-' : '' }}{{ l.amount | money }}</td></tr>
                }
              </tbody>
              <tfoot>
                <tr><td colspan="2">Gross</td><td class="num">{{ slip.gross | money }}</td></tr>
                <tr><td colspan="2">Net pay</td><td class="num">{{ slip.net | money }}</td></tr>
              </tfoot>
            </table>
          }
        </div>
      }
    </erp-dialog>

    <erp-dialog [title]="'Periods of ' + (periodsOf()?.name ?? '')" [side]="true" [visible]="!!periodsOf()" (visibleChange)="$event || periodsOf.set(null)" width="560px">
      @if (periods.error(); as err) {
        <erp-error-state [problem]="err" (retry)="showPeriods(periodsOf()!)" />
      } @else if (periods.loading()) {
        <erp-skeleton [lines]="6" height="24px" />
      } @else {
        <div class="scroll">
          <table class="erp-table periods" aria-label="Pay periods">
            <thead><tr><th>Period</th><th>Attendance closes</th><th>Paid on</th><th>Run</th></tr></thead>
            <tbody>
              @for (x of periods.data() ?? []; track x.start) {
                <tr><td>{{ day(x.start) }} to {{ day(x.end) }}</td><td>{{ day(x.cutoff) }}</td><td>{{ day(x.pay_date) }}</td><td>{{ x.run_no ?? '' }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    </erp-dialog>
  `,
  styles: `
    erp-tabs {
      display: block;
      margin-block-end: var(--sp-4);
    }
    .scroll {
      overflow-x: auto;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
      gap: var(--sp-3) var(--sp-4);
      align-items: start;
      margin-block-end: var(--sp-4);
    }
    .intro {
      margin: 0 0 var(--sp-3);
    }
    .periods td {
      white-space: nowrap;
    }
    .start {
      justify-content: flex-start;
      align-items: start;
      margin-block-start: 0;
    }
    .full {
      grid-column: 1 / -1;
    }
    .row {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: end;
      justify-content: space-between;
      margin: var(--sp-3) 0;
    }
    .fill {
      margin-block-start: 23px;
    }
    .try {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-3);
      align-items: end;
    }
    .line {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--sp-3);
      font-size: 13px;
      font-weight: 550;
    }
    .act {
      width: 1%;
      white-space: nowrap;
    }
    .result {
      margin-block-start: var(--sp-4);
    }
    code {
      display: -webkit-box;
      max-width: 420px;
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    .err {
      margin: var(--sp-3) 0 0;
      color: var(--danger);
      font-size: 13px;
    }
  `,
})
export class PayrollSetupPage {
  private readonly api = inject(PaySetupApi);
  private readonly payroll = inject(PayrollApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canComponent = this.auth.can('payroll.component.create');
  protected readonly canEditComponent = this.auth.can('payroll.component.edit');
  protected readonly canEditStructure = this.auth.can('payroll.structure.edit');
  protected readonly canStructure = this.auth.can('payroll.structure.create');
  protected readonly canSlabs = this.auth.can('payroll.tax_slab.edit');

  protected readonly tabs = [
    { id: 'components', label: 'Components' },
    { id: 'structures', label: 'Structures' },
    { id: 'groups', label: 'Pay groups' },
    { id: 'slabs', label: 'Income tax slabs' },
  ];
  protected readonly kinds = COMPONENT_KINDS;
  protected readonly calcs = CALCS;
  protected readonly roles = ACCOUNT_ROLES;
  protected readonly freqs = FREQUENCIES;
  protected readonly months = Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: new Date(2026, i, 1).toLocaleString('en', { month: 'long' }) }));
  protected readonly tab = signal<Tab>('components');
  protected readonly busy = signal(false);
  protected readonly problem = signal<string | null>(null);
  protected readonly data = loadState<SetupData>();
  protected readonly d = computed(() => this.data.data() ?? { components: [], structures: [], groups: [], starterSlabs: [] });
  protected readonly starterLeft = computed(() => {
    const m = missingPayroll(this.d().components, this.d().structures, this.d().groups, this.d().starterSlabs.length > 0);
    return m.components.length > 0 || m.structure || m.group || m.slabs;
  });

  protected readonly activeComponents = computed(() => this.d().components.filter((x) => x.is_active));
  protected readonly compOpen = signal(false);
  /** The component being changed; null while adding one. */
  protected readonly compWas = signal<PayComponent | null>(null);
  protected readonly cActive = signal(true);
  protected readonly cCode = signal('');
  protected readonly cName = signal('');
  protected readonly cKind = signal('earning');
  protected readonly cCalc = signal('fixed');
  protected readonly cRole = signal('salary_expense');
  protected readonly cSort = signal('100');
  protected readonly cTaxable = signal(true);
  protected readonly cFormula = signal('');
  protected readonly checking = signal(false);
  protected readonly checked = signal<{ valid: boolean; error: string; variables: string[] | null } | null>(null);

  protected readonly structOpen = signal(false);
  protected readonly sCode = signal('');
  protected readonly sName = signal('');
  protected readonly sPick = signal<Record<string, string>>({});

  protected readonly groupOpen = signal(false);
  protected readonly groupWas = signal<PayGroup | null>(null);
  protected readonly gActive = signal(true);
  protected readonly gCode = signal('');
  protected readonly gName = signal('');
  protected readonly gFreq = signal('monthly');
  protected readonly gCountry = signal('PK');
  protected readonly gStart = signal('7');
  protected readonly gRound = signal('1');
  protected readonly gNoAtt = signal(true);
  protected readonly gStartDay = signal('1');
  protected readonly gSplit = signal('15');
  protected readonly gAnchor = signal('');
  protected readonly gCutoff = signal('0');
  protected readonly gPayDay = signal('0');

  protected readonly hr = inject(HrApi);
  protected readonly employeeName = employeeName;
  protected readonly employeeNumber = employeeNumber;
  protected readonly day = dateOnly;
  protected readonly canSalary = this.auth.can('payroll.salary.view');
  protected readonly trying = signal<Structure | null>(null);
  protected readonly tryEmp = signal<Employee | null>(null);
  protected readonly tryDate = signal(today());
  protected readonly tryFields = signal<{ code: string; name: string; value: string }[]>([]);
  protected readonly preview = signal<PreviewResult | null>(null);

  protected readonly periodsOf = signal<PayGroup | null>(null);
  protected readonly periods = loadState<PayPeriod[]>();

  protected readonly country = signal('PK');
  protected readonly taxYear = signal(String(taxYearOf(today())));
  protected readonly slabs = loadState<SlabRow[]>();
  protected readonly rows = signal<SlabRow[]>([]);
  protected readonly income = signal('1800000');
  protected readonly tryTax = computed(() => slabTax(this.rows(), this.income()));
  protected readonly tryMonthly = computed(() => toFixed(dec(this.tryTax()).div(12), 2));

  constructor() {
    this.load();
    effect(() => {
      if (this.tab() !== 'slabs') return;
      const c = this.country().trim().toUpperCase();
      const y = Number(this.taxYear());
      if (c.length !== 2 || y < 2000) return;
      untracked(() => this.slabs.run(this.api.taxSlabs(c, y), (r) => this.rows.set(r)));
    });
  }

  protected load(): void {
    const soft = <T>(src: Observable<T[]>) => src.pipe(catchError(() => of([] as T[])));
    this.data.run(
      forkJoin({
        components: soft(this.api.components()),
        structures: soft(this.api.structures()),
        groups: soft(this.payroll.payGroups()),
        starterSlabs: soft(this.api.taxSlabs('PK', PK_PAYROLL.slabYear)),
      }),
    );
  }

  protected kindLabel(v: string): string {
    return label(COMPONENT_KINDS, v);
  }
  protected calcLabel(v: string): string {
    return label(CALCS, v);
  }
  protected roleLabel(v: string): string {
    return label(ACCOUNT_ROLES, v);
  }
  protected freqLabel(v: string): string {
    return label(FREQUENCIES, v);
  }
  protected monthName(m: number): string {
    return this.months[m - 1]?.label ?? '';
  }
  protected linesText(s: Structure): string {
    return (s.lines ?? []).map((l) => (l.default_value ? `${l.code} ${l.default_value}` : l.code)).join(', ');
  }

  protected openPreview(s: Structure): void {
    this.problem.set(null);
    this.preview.set(null);
    this.tryEmp.set(null);
    this.tryDate.set(today());
    const entered = new Set(this.d().components.filter((x) => x.calc === 'input').map((x) => x.code));
    this.tryFields.set([...salaryFields(s, this.d().components), ...(s.lines ?? []).filter((l) => entered.has(l.code)).map((l) => ({ code: l.code, name: l.name, value: '' }))]);
    this.trying.set(s);
  }

  protected setTry(code: string, v: string): void {
    this.tryFields.update((fs) => fs.map((f) => (f.code === code ? { ...f, value: v } : f)));
  }

  protected runPreview(): void {
    const s = this.trying();
    if (!s) return;
    this.problem.set(null);
    this.busy.set(true);
    this.api.preview(previewBody(s.id, this.d().components, this.tryFields(), this.tryEmp()?.id, this.tryDate())).subscribe({
      next: (v) => {
        this.busy.set(false);
        this.preview.set(v);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.preview.set(null);
        const p = toProblem(e);
        this.problem.set(p.detail ?? p.title);
      },
    });
  }

  protected showPeriods(g: PayGroup): void {
    if (this.periodsOf()?.id !== g.id) this.periods.set(null);
    this.periodsOf.set(g);
    this.periods.run(this.payroll.periods(g.id, `${today().slice(0, 4)}-01-01`, 14));
  }

  protected starter(): void {
    this.busy.set(true);
    this.api.addStarter(missingPayroll(this.d().components, this.d().structures, this.d().groups, this.d().starterSlabs.length > 0)).subscribe({
      next: (n) => {
        this.busy.set(false);
        this.toast.success(`${n} payroll settings added`, 'Put employees in the Monthly staff pay group, then give each a salary.');
        this.load();
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.toast.problem(toProblem(e));
        this.load();
      },
    });
  }

  protected openComponent(x?: PayComponent): void {
    this.problem.set(null);
    this.checked.set(null);
    this.compWas.set(x ?? null);
    this.cCode.set(x?.code ?? '');
    this.cName.set(x?.name ?? '');
    this.cFormula.set(x?.formula ?? '');
    this.cKind.set(x?.kind ?? 'earning');
    this.cCalc.set(x?.calc ?? 'fixed');
    this.cRole.set(x?.account_role || 'salary_expense');
    this.cSort.set(String(x?.sort_order ?? 100));
    this.cTaxable.set(x?.taxable ?? true);
    this.cActive.set(x?.is_active ?? true);
    this.compOpen.set(true);
  }

  protected check(): void {
    this.checking.set(true);
    this.api.checkFormula(this.cFormula()).subscribe({
      next: (r) => {
        this.checking.set(false);
        this.checked.set(r);
      },
      error: (e: unknown) => {
        this.checking.set(false);
        this.toast.problem(toProblem(e));
      },
    });
  }

  protected saveComponent(): void {
    const code = this.cCode().trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9_]*$/.test(code) || !this.cName().trim()) return this.problem.set('Enter a code (capitals, digits, _) and a name.');
    if (this.cCalc() === 'formula' && !this.cFormula().trim()) return this.problem.set('Enter the formula.');
    const was = this.compWas();
    const body = {
      name: this.cName().trim(),
      formula: this.cCalc() === 'formula' ? this.cFormula().trim() : undefined,
      taxable: this.cTaxable(),
      account_role: this.cRole(),
      sort_order: Number(this.cSort() || 0),
    };
    this.busy.set(true);
    const saved: Observable<unknown> = was
      ? this.api.changeComponent(was.id, { ...body, is_active: this.cActive(), version: was.version })
      : this.api.addComponent({ ...body, code, kind: this.cKind(), calc: this.cCalc() });
    saved.subscribe({ next: () => this.done(`${code} ${was ? 'changed' : 'added'}`, () => this.compOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openStructure(): void {
    this.problem.set(null);
    this.sCode.set('');
    this.sName.set('');
    this.sPick.set({});
    this.structOpen.set(true);
  }

  protected toggleLine(code: string, on: boolean): void {
    this.sPick.update((p) => {
      const n = { ...p };
      if (on) n[code] = '';
      else delete n[code];
      return n;
    });
  }

  protected setLine(code: string, v: string): void {
    this.sPick.update((p) => ({ ...p, [code]: v }));
  }

  protected saveStructure(): void {
    const picked = this.sPick();
    if (!this.sCode().trim() || !this.sName().trim()) return this.problem.set('Enter a code and a name.');
    if (!Object.keys(picked).length) return this.problem.set('Tick at least one component.');
    this.busy.set(true);
    this.api
      .addStructure({
        code: this.sCode().trim().toUpperCase(),
        name: this.sName().trim(),
        lines: this.d().components.filter((x) => picked[x.code] !== undefined).map((x) => ({ component: x.code, default_value: picked[x.code] || undefined })),
      })
      .subscribe({ next: () => this.done('Structure added', () => this.structOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected openGroup(g?: PayGroup): void {
    this.problem.set(null);
    const c = g?.calendar;
    this.groupWas.set(g ?? null);
    this.gCode.set(g?.code ?? '');
    this.gName.set(g?.name ?? '');
    this.gFreq.set(g?.frequency ?? 'monthly');
    this.gCountry.set(g?.country ?? 'PK');
    this.gStart.set(String(g?.tax_year_start_month ?? 7));
    this.gRound.set(g?.net_rounding ?? '1');
    this.gNoAtt.set(g ? !!g.pay_without_attendance : true);
    this.gStartDay.set(String(c?.start_day || 1));
    this.gSplit.set(String(c?.split_day || 15));
    this.gAnchor.set(dateOnly(c?.anchor_date));
    this.gCutoff.set(String(c?.cutoff_days ?? 0));
    this.gPayDay.set(String(c?.pay_day_offset ?? 0));
    this.gActive.set(g?.is_active ?? true);
    this.groupOpen.set(true);
  }

  private calendar(): PayCalendar {
    const n = (v: string): number | undefined => Number(v) || undefined;
    const f = this.gFreq();
    return {
      start_day: f === 'monthly' ? n(this.gStartDay()) : undefined,
      split_day: f === 'semi_monthly' ? n(this.gSplit()) : undefined,
      anchor_date: f === 'weekly' || f === 'biweekly' ? this.gAnchor() || undefined : undefined,
      cutoff_days: n(this.gCutoff()),
      pay_day_offset: n(this.gPayDay()),
    };
  }

  protected saveGroup(): void {
    if (!this.gCode().trim() || !this.gName().trim()) return this.problem.set('Enter a code and a name.');
    if (this.gCountry().trim().length !== 2) return this.problem.set('Enter the two-letter country, for example PK.');
    const was = this.groupWas();
    const body = {
      code: this.gCode().trim().toUpperCase(),
      name: this.gName().trim(),
      frequency: this.gFreq(),
      country: this.gCountry().trim().toUpperCase(),
      tax_year_start_month: Number(this.gStart()),
      net_rounding: this.gRound() || '0',
      pay_without_attendance: this.gNoAtt(),
      calendar: this.calendar(),
    };
    this.busy.set(true);
    const saved: Observable<unknown> = was ? this.api.changePayGroup(was.id, { ...body, is_active: this.gActive(), version: was.version }) : this.api.addPayGroup(body);
    saved.subscribe({ next: () => this.done(was ? 'Pay group changed' : 'Pay group added', () => this.groupOpen.set(false)), error: (e: unknown) => this.fail(e) });
  }

  protected pct(rate: string): string {
    return rate === '' ? '' : dec(rate || 0).times(100).toString();
  }

  protected fraction(pct: string): string {
    return pct === '' ? '' : toFixed(dec(pct || 0).div(100), 6);
  }

  protected setRow(i: number, key: keyof SlabRow, v: string): void {
    this.rows.update((rs) => rs.map((r, j) => (j === i ? { ...r, [key]: key === 'to_amount' ? v || null : v } : r)));
  }

  protected addRow(): void {
    this.rows.update((rs) => {
      const last = rs[rs.length - 1];
      return [...rs, { from_amount: last?.to_amount ?? (last ? '' : '0'), to_amount: null, fixed: '', rate: '' }];
    });
  }

  protected removeRow(i: number): void {
    this.rows.update((rs) => rs.filter((_, j) => j !== i));
  }

  protected useStarterSlabs(): void {
    this.rows.set(PK_PAYROLL.slabs.map((r) => ({ ...r })));
  }

  protected saveSlabs(): void {
    const msg = slabsProblem(this.rows());
    this.problem.set(msg);
    if (msg) return;
    const c = this.country().trim().toUpperCase();
    const y = Number(this.taxYear());
    this.busy.set(true);
    this.api.setTaxSlabs(c, y, this.rows()).subscribe({ next: () => this.done(`Tax slabs for ${c} ${y} saved`), error: (e: unknown) => this.fail(e) });
  }

  private done(msg: string, after?: () => void): void {
    this.busy.set(false);
    after?.();
    this.toast.success(msg);
    this.load();
  }

  private fail(e: unknown): void {
    this.busy.set(false);
    const p = toProblem(e);
    this.problem.set(p.detail ?? p.title);
    this.toast.problem(p);
  }
}
