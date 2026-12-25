import { Routes } from '@angular/router';
import { permissionGuard } from '../../core/auth/auth.guard';

/** /projects/... (permissions as in backend/internal/modules/projects/http.go). */
export const PROJECTS_ROUTES: Routes = [
  {
    path: '',
    pathMatch: 'full',
    title: 'Projects',
    canActivate: [permissionGuard('projects.project.view')],
    loadComponent: () => import('./project-list.page').then((m) => m.ProjectListPage),
  },
  {
    path: 'new',
    title: 'New project',
    canActivate: [permissionGuard('projects.project.create')],
    loadComponent: () => import('./project-form.page').then((m) => m.ProjectFormPage),
  },
  {
    path: 'entries',
    title: 'Project entries',
    canActivate: [permissionGuard('projects.entry.view')],
    loadComponent: () => import('./entry-list.page').then((m) => m.ProjectEntryListPage),
  },
  {
    path: 'entries/:id',
    title: 'Project entry',
    canActivate: [permissionGuard('projects.entry.view')],
    loadComponent: () => import('./entry-detail.page').then((m) => m.ProjectEntryDetailPage),
  },
  {
    path: ':id/edit',
    title: 'Edit project',
    canActivate: [permissionGuard('projects.project.edit')],
    loadComponent: () => import('./project-form.page').then((m) => m.ProjectFormPage),
  },
  {
    path: ':id',
    title: 'Project',
    canActivate: [permissionGuard('projects.project.view')],
    loadComponent: () => import('./project-detail.page').then((m) => m.ProjectDetailPage),
  },
];
