import { statusLabel } from '../../shared/util/status';

/** One kind of automatic posting: what it is for in words, and the kind of account it needs (acct/seed.go). */
export interface RoleInfo {
  role: string;
  label: string;
  help: string;
  type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  /** Its account cannot change once it has postings: a list of documents must agree with it. */
  fixed?: boolean;
  /** Only used with these modules (any of the permissions). */
  need?: string[];
}
export interface RoleGroup {
  title: string;
  roles: RoleInfo[];
}

const MFG = ['mfg.assembly.view', 'mfg.work_order.view'];
const PAY = ['payroll.run.view'];
const PROJ = ['projects.project.view'];
const ASSETS = ['acct.fixed_asset.view'];
const POS = ['pos.shift.view', 'reports.pos.view'];

/** The posting accounts in the order a bookkeeper looks for them. */
export const ROLE_GROUPS: RoleGroup[] = [
  {
    title: 'Sales',
    roles: [
      { role: 'sales', label: 'Sales', help: 'What customers are invoiced, before tax', type: 'income' },
      { role: 'sales_returns', label: 'Sales returns', help: 'Goods customers bring back', type: 'income' },
      { role: 'sales_discount', label: 'Discounts given', help: 'Discounts on invoices', type: 'income' },
      { role: 'cogs', label: 'Cost of goods sold', help: 'Cost of what was sold', type: 'expense' },
      { role: 'late_fee_income', label: 'Late fees', help: 'Fees on overdue installments', type: 'income' },
      { role: 'freight_expense', label: 'Delivery cost', help: 'Freight paid to deliver sales', type: 'expense' },
      { role: 'commission_expense', label: 'Commission', help: 'Commission earned by sales staff', type: 'expense' },
      { role: 'loyalty_expense', label: 'Loyalty points', help: 'Points customers earn', type: 'expense' },
      { role: 'rounding', label: 'Rounding', help: 'Paisa differences of rounded bills', type: 'expense' },
    ],
  },
  {
    title: 'Customers and vendors',
    roles: [
      { role: 'ar', label: 'Customers owe us', help: 'Unpaid invoices (receivables)', type: 'asset', fixed: true },
      { role: 'customer_advances', label: 'Customer advances', help: 'Money paid ahead by customers', type: 'liability', fixed: true },
      { role: 'ap', label: 'We owe vendors', help: 'Unpaid bills (payables)', type: 'liability', fixed: true },
      { role: 'vendor_advances', label: 'Vendor advances', help: 'Money paid ahead to vendors', type: 'asset', fixed: true },
      { role: 'loans_receivable', label: 'Loans given', help: 'Udhaar lent as cash', type: 'asset', fixed: true },
      { role: 'bad_debt', label: 'Bad debts', help: 'Balances written off', type: 'expense' },
      { role: 'stored_value_liability', label: 'Gift cards and store credit', help: 'Value customers can still spend', type: 'liability' },
      { role: 'commission_payable', label: 'Commission to pay', help: 'Earned, not paid out yet', type: 'liability' },
    ],
  },
  {
    title: 'Money',
    roles: [
      { role: 'cash', label: 'Cash', help: 'Cash receipts and payments without a named cash box', type: 'asset' },
      { role: 'bank', label: 'Bank', help: 'Bank receipts and payments without a named account', type: 'asset' },
      { role: 'card_clearing', label: 'Card and wallet payments', help: 'Taken by card, waiting for the bank', type: 'asset' },
      { role: 'pos_clearing', label: 'Till clearing', help: 'Till money between shift and safe', type: 'asset', need: POS },
      { role: 'rider_cash', label: 'Cash with riders', help: 'Collected on delivery, not handed in', type: 'asset', need: POS },
      { role: 'cash_over_short', label: 'Cash over and short', help: 'Differences when a till is counted', type: 'expense' },
      { role: 'bank_charges', label: 'Bank charges', help: 'What banks deduct', type: 'expense' },
      { role: 'fx_gain', label: 'Exchange gain', help: 'Gain on foreign money', type: 'income' },
      { role: 'fx_loss', label: 'Exchange loss', help: 'Loss on foreign money', type: 'expense' },
    ],
  },
  {
    title: 'Stock and buying',
    roles: [
      { role: 'inventory', label: 'Stock', help: 'Value of goods in hand', type: 'asset', fixed: true },
      { role: 'grni', label: 'Received, not billed', help: 'Goods in before the vendor bill', type: 'liability' },
      { role: 'purchase_price_variance', label: 'Purchase price difference', help: 'Bill differs from the order price', type: 'expense' },
      { role: 'landed_cost_clearing', label: 'Landed cost', help: 'Freight and duty waiting to join the stock cost', type: 'liability' },
      { role: 'inventory_gain', label: 'Stock gain', help: 'More counted than on record', type: 'income' },
      { role: 'loss_damage', label: 'Damage', help: 'Stock written off as damaged', type: 'expense' },
      { role: 'loss_expiry', label: 'Expired stock', help: 'Stock past its date', type: 'expense' },
      { role: 'loss_shrinkage', label: 'Shrinkage', help: 'Stock missing in a count', type: 'expense' },
      { role: 'loss_waste', label: 'Waste', help: 'Stock thrown away', type: 'expense' },
      { role: 'weight_variance', label: 'Weight difference', help: 'Catch-weight differences', type: 'expense' },
    ],
  },
  {
    title: 'Tax',
    roles: [
      { role: 'tax_payable', label: 'Sales tax to pay', help: 'Tax charged on sales', type: 'liability' },
      { role: 'input_tax', label: 'Input tax', help: 'Tax paid on purchases', type: 'asset' },
      { role: 'tax_receivable', label: 'Tax refund due', help: 'Refund claimed from the tax office', type: 'asset' },
      { role: 'wht_payable', label: 'Withholding tax to pay', help: 'Withheld from vendors', type: 'liability' },
      { role: 'wht_receivable', label: 'Withholding tax to claim', help: 'Withheld by customers', type: 'asset' },
    ],
  },
  {
    title: 'Production',
    roles: [
      { role: 'wip', label: 'Work in progress', help: 'Materials and labour in open work orders', type: 'asset', fixed: true, need: MFG },
      { role: 'labor_applied', label: 'Labour in production', help: 'Labour charged to what is made', type: 'expense', need: MFG },
      { role: 'overhead_absorbed', label: 'Overhead in production', help: 'Overhead charged to what is made', type: 'expense', need: MFG },
      { role: 'production_variance', label: 'Production difference', help: 'Actual cost against the recipe', type: 'expense', need: MFG },
      { role: 'loss_unpack', label: 'Unpacking loss', help: 'Loss when packs are opened', type: 'expense' },
    ],
  },
  {
    title: 'Projects',
    roles: [
      { role: 'project_revenue', label: 'Project revenue', help: 'Bills to project customers', type: 'income', need: PROJ },
      { role: 'project_material', label: 'Project materials', help: 'Stock used on projects', type: 'expense', need: PROJ },
      { role: 'project_labor', label: 'Project labour', help: 'Hours charged to projects', type: 'expense', need: PROJ },
      { role: 'project_subcontract', label: 'Project subcontractors', help: 'Work done by others', type: 'expense', need: PROJ },
      { role: 'project_other', label: 'Other project costs', help: 'Expenses of projects', type: 'expense', need: PROJ },
      { role: 'retention_receivable', label: 'Retention held by customers', help: 'Kept back until the work is accepted', type: 'asset', need: PROJ },
      { role: 'retention_payable', label: 'Retention we hold', help: 'Kept back from subcontractors', type: 'liability', need: PROJ },
    ],
  },
  {
    title: 'Pay',
    roles: [
      { role: 'salary_expense', label: 'Salaries', help: 'Pay of the month', type: 'expense', need: PAY },
      { role: 'employer_contribution_expense', label: 'Employer contributions', help: 'EOBI, social security and funds', type: 'expense', need: PAY },
      { role: 'salary_payable', label: 'Salaries to pay', help: 'Approved, not paid yet', type: 'liability', need: PAY },
      { role: 'wages_payable', label: 'Wages to pay', help: 'Piece and daily wages', type: 'liability', need: PAY },
      { role: 'payroll_tax_payable', label: 'Income tax on pay', help: 'Withheld from salaries', type: 'liability', need: PAY },
      { role: 'provident_fund_payable', label: 'Provident fund', help: 'Fund contributions to hand over', type: 'liability', need: PAY },
      { role: 'social_security_payable', label: 'Social security', help: 'EOBI and social security to pay', type: 'liability', need: PAY },
      { role: 'staff_advances', label: 'Staff advances', help: 'Loans and advances to staff', type: 'asset', need: PAY },
    ],
  },
  {
    title: 'Assets and year end',
    roles: [
      { role: 'fixed_assets', label: 'Fixed assets', help: 'Equipment, vehicles, furniture', type: 'asset' },
      { role: 'accum_depreciation', label: 'Depreciation so far', help: 'Taken off the value of assets', type: 'asset' },
      { role: 'depreciation_expense', label: 'Depreciation', help: 'Wear of assets in the period', type: 'expense' },
      { role: 'asset_disposal_gain', label: 'Gain on selling assets', help: 'Sold for more than the book value', type: 'income', need: ASSETS },
      { role: 'asset_disposal_loss', label: 'Loss on selling assets', help: 'Sold for less, or scrapped', type: 'expense', need: ASSETS },
      { role: 'opening_equity', label: 'Opening balance equity', help: 'What does not balance in the opening entry', type: 'equity' },
      { role: 'retained_earnings', label: 'Retained earnings', help: 'Profit kept when a year is closed', type: 'equity' },
    ],
  },
];

const BY_ROLE = new Map(ROLE_GROUPS.flatMap((g) => g.roles).map((r) => [r.role, r]));
export const roleInfo = (role: string): RoleInfo | undefined => BY_ROLE.get(role);
export const roleLabel = (role: string): string => BY_ROLE.get(role)?.label ?? statusLabel(role);
