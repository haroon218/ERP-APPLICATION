import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

export const ITEM_ROUTES: Routes = [
  { path: '', title: 'Items', loadComponent: () => import('./item-list.page').then((m) => m.ItemListPage) },
  {
    path: 'new',
    title: 'New item',
    canActivate: [permissionGuard('inventory.item.create')],
    loadComponent: () => import('./item-form.page').then((m) => m.ItemFormPage),
  },
  { path: ':id', title: 'Item', loadComponent: () => import('./item-form.page').then((m) => m.ItemFormPage) },
  { path: ':id/story', title: 'Item Story', loadComponent: () => import('./item-story.page').then((m) => m.ItemStoryPage) },
];
