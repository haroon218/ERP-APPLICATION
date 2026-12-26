import { Routes } from '@angular/router';
import { provideTranslocoScope } from '@jsverse/transloco';
import { permissionGuard } from '../../core/auth/auth.guard';

const companies = () => import('./company-list.page').then((m) => m.CompanyListPage);
const company = () => import('./company-form.page').then((m) => m.CompanyFormPage);
const branches = () => import('./branch-list.page').then((m) => m.BranchListPage);
const branch = () => import('./branch-form.page').then((m) => m.BranchFormPage);
const warehouses = () => import('./warehouse-list.page').then((m) => m.WarehouseListPage);
const warehouse = () => import('./warehouse-form.page').then((m) => m.WarehouseFormPage);
const users = () => import('./user-list.page').then((m) => m.UserListPage);
const user = () => import('./user-form.page').then((m) => m.UserFormPage);
const roles = () => import('./role-list.page').then((m) => m.RoleListPage);
const role = () => import('./role-form.page').then((m) => m.RoleFormPage);
const registers = () => import('./register-list.page').then((m) => m.RegisterListPage);
const register = () => import('./register-form.page').then((m) => m.RegisterFormPage);
const offlineReview = () => import('./offline-review.page').then((m) => m.OfflineReviewPage);
const tables = () => import('./tables.page').then((m) => m.TablesPage);
const menuChoices = () => import('./menu-choices.page').then((m) => m.MenuChoicesPage);
const deals = () => import('./deals.page').then((m) => m.DealsPage);
const delivery = () => import('./delivery.page').then((m) => m.DeliveryPage);
const modules = () => import('./modules.page').then((m) => m.ModulesPage);
const customerGroups = () => import('./customer-groups.page').then((m) => m.CustomerGroupsPage);
const notificationRules = () => import('./notification-rules.page').then((m) => m.NotificationRulesPage);
const imports = () => import('./imports.page').then((m) => m.ImportsPage);
const printTemplates = () => import('./print-templates.page').then((m) => m.PrintTemplatesPage);
const apiKeys = () => import('./api-keys.page').then((m) => m.ApiKeysPage);
const webhooks = () => import('./webhooks.page').then((m) => m.WebhooksPage);
const customFields = () => import('./custom-fields.page').then((m) => m.CustomFieldsPage);
const paymentTerms = () => import('./payment-terms.page').then((m) => m.PaymentTermsPage);
const promotions = () => import('./promotions.page').then((m) => m.PromotionsPage);
const loyalty = () => import('./loyalty.page').then((m) => m.LoyaltyPage);
const fiscal = () => import('./fiscal.page').then((m) => m.FiscalPage);
const coupons = () => import('./coupons.page').then((m) => m.CouponsPage);
const auditLog = () => import('./audit-log.page').then((m) => m.AuditLogPage);
const jobRuns = () => import('./job-runs.page').then((m) => m.JobRunsPage);
const securityPolicy = () => import('./security-policy.page').then((m) => m.SecurityPolicyPage);
const orderFlow = () => import('./order-flow.page').then((m) => m.OrderFlowPage);
const foodpanda = () => import('./foodpanda.page').then((m) => m.FoodpandaPage);
const kitchens = () => import('./kitchens.page').then((m) => m.KitchensPage);

/** Company, branch and warehouse setup, users and POS registers. Text comes from the `settings` scope. */
export const SETTINGS_ROUTES: Routes = [
  {
    path: '',
    providers: [provideTranslocoScope('settings')],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'companies' },
      { path: 'companies', title: 'Companies', canActivate: [permissionGuard('core.company.view', 'core.company.create')], loadComponent: companies },
      { path: 'companies/new', title: 'New company', canActivate: [permissionGuard('core.company.create')], loadComponent: company },
      { path: 'companies/:id', title: 'Company', canActivate: [permissionGuard('core.company.view')], loadComponent: company },
      { path: 'branches', title: 'Branches', canActivate: [permissionGuard('core.branch.view')], loadComponent: branches },
      { path: 'branches/new', title: 'New branch', canActivate: [permissionGuard('core.branch.create')], loadComponent: branch },
      { path: 'branches/:id', title: 'Branch', canActivate: [permissionGuard('core.branch.view')], loadComponent: branch },
      { path: 'warehouses', title: 'Warehouses', canActivate: [permissionGuard('core.warehouse.view')], loadComponent: warehouses },
      { path: 'warehouses/new', title: 'New warehouse', canActivate: [permissionGuard('core.warehouse.create')], loadComponent: warehouse },
      { path: 'warehouses/:id', title: 'Warehouse', canActivate: [permissionGuard('core.warehouse.view')], loadComponent: warehouse },
      // core.PermUserView, PermUserCreate (backend/internal/modules/core/permissions.go).
      { path: 'users', title: 'Users', canActivate: [permissionGuard('core.user.view')], loadComponent: users },
      { path: 'users/new', title: 'New user', canActivate: [permissionGuard('core.user.create')], loadComponent: user },
      { path: 'users/:id', title: 'User', canActivate: [permissionGuard('core.user.view')], loadComponent: user },
      // pos.PermRegisterManage (backend/internal/modules/pos/pos.go): creating and changing registers.
      { path: 'roles', title: 'Roles & Permissions', canActivate: [permissionGuard('core.role.view')], loadComponent: roles },
      { path: 'roles/new', title: 'New role', canActivate: [permissionGuard('core.role.create')], loadComponent: role },
      { path: 'roles/:id', title: 'Role', canActivate: [permissionGuard('core.role.view')], loadComponent: role },
      { path: 'pos-registers', title: 'POS registers', canActivate: [permissionGuard('pos.register.manage')], loadComponent: registers },
      { path: 'pos-registers/new', title: 'New POS register', canActivate: [permissionGuard('pos.register.manage')], loadComponent: register },
      { path: 'pos-registers/:id', title: 'POS register', canActivate: [permissionGuard('pos.register.manage')], loadComponent: register },
      { path: 'offline-receipts', title: 'Offline Receipts', canActivate: [permissionGuard('pos.override.grant', 'pos.shift.view')], loadComponent: offlineReview },
      { path: 'tables', title: 'Tables', canActivate: [permissionGuard('pos.table.manage')], loadComponent: tables },
      { path: 'menu-choices', title: 'Menu Choices', canActivate: [permissionGuard('pos.menu.manage')], loadComponent: menuChoices },
      { path: 'deals', title: 'Deals', canActivate: [permissionGuard('pos.menu.manage')], loadComponent: deals },
      { path: 'modules', title: 'Modules', canActivate: [permissionGuard('core.settings.manage')], loadComponent: modules },
      { path: 'customer-groups', title: 'Customer Groups', canActivate: [permissionGuard('core.customer.view')], loadComponent: customerGroups },
      { path: 'notification-rules', title: 'Notification Rules', canActivate: [permissionGuard('core.notification_rule.view')], loadComponent: notificationRules },
      { path: 'import', title: 'Import', canActivate: [permissionGuard('core.import.create')], loadComponent: imports },
      { path: 'print-layouts', title: 'Print Layouts', canActivate: [permissionGuard('core.template.view')], loadComponent: printTemplates },
      { path: 'api-keys', title: 'API Keys', canActivate: [permissionGuard('core.api_key.view')], loadComponent: apiKeys },
      { path: 'webhooks', title: 'Webhooks', canActivate: [permissionGuard('core.webhook.view')], loadComponent: webhooks },
      { path: 'extra-fields', title: 'Extra Fields', canActivate: [permissionGuard('core.custom_field.view')], loadComponent: customFields },
      { path: 'sign-in-security', title: 'Sign-in Security', canActivate: [permissionGuard('core.settings.manage')], loadComponent: securityPolicy },
      { path: 'audit-log', title: 'Audit Log', canActivate: [permissionGuard('audit.log.view')], loadComponent: auditLog },
      { path: 'background-jobs', title: 'Background Jobs', canActivate: [permissionGuard('core.job_run.view')], loadComponent: jobRuns },
      { path: 'payment-terms', title: 'Payment Terms', canActivate: [permissionGuard('core.party.view')], loadComponent: paymentTerms },
      { path: 'promotions', title: 'Promotions', canActivate: [permissionGuard('inventory.promotion.view')], loadComponent: promotions },
      { path: 'loyalty', title: 'Loyalty and gift cards', canActivate: [permissionGuard('pos.stored_value.manage')], loadComponent: loyalty },
      { path: 'fiscal', title: 'Fiscal Devices', canActivate: [permissionGuard('pos.fiscal.manage')], loadComponent: fiscal },
      { path: 'coupons', title: 'Coupons', canActivate: [permissionGuard('pos.coupon.manage')], loadComponent: coupons },
      { path: 'order-flow', title: 'Order Flow', canActivate: [permissionGuard('pos.kitchen.setup')], loadComponent: orderFlow },
      { path: 'foodpanda', title: 'Foodpanda', canActivate: [permissionGuard('pos.foodpanda.manage')], loadComponent: foodpanda },
      { path: 'kitchens', title: 'Kitchens', canActivate: [permissionGuard('pos.kitchen.setup')], loadComponent: kitchens },
      { path: 'delivery', title: 'Delivery', canActivate: [permissionGuard('pos.delivery.setup')], loadComponent: delivery },
    ],
  },
];
