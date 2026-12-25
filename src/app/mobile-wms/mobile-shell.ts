import { ChangeDetectionStrategy, Component, Injectable, ViewEncapsulation, inject, signal } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { Observable, map, of, tap } from 'rxjs';
import { IconComponent } from '../shared/ui/icon';
import { WmsApi, WmsTask, WmsWarehouse } from '../features/wms/wms.api';

/**
 * The handheld's task list, shared by the list and the task screens so a task opened from the list
 * (or pulled with "Next task") needs no extra request. There is no GET /wms/tasks/{id}: a task opened
 * by URL is looked up in GET /wms/tasks/mine.
 */
@Injectable({ providedIn: 'root' })
export class MobileTasks {
  private readonly api = inject(WmsApi);
  readonly list = signal<WmsTask[]>([]);

  load(warehouseId: string): Observable<WmsTask[]> {
    return this.api.myTasks(warehouseId).pipe(tap((l) => this.list.set(l ?? [])));
  }

  /** Puts a task (pulled or changed) into the list, first if it is new. */
  put(t: WmsTask): void {
    this.list.update((l) => (l.some((x) => x.id === t.id) ? l.map((x) => (x.id === t.id ? { ...x, ...t } : x)) : [t, ...l]));
  }

  drop(id: string): void {
    this.list.update((l) => l.filter((x) => x.id !== id));
  }

  /** The task by id, from the list or else from a fresh GET /tasks/mine. */
  find(warehouseId: string, id: string): Observable<WmsTask | null> {
    const hit = this.list().find((t) => t.id === id);
    if (hit) return of(hit);
    return this.load(warehouseId).pipe(map((l) => l.find((t) => t.id === id) ?? null));
  }
}

/** Full-screen phone layout for warehouse staff (/m): top bar with the warehouse, big bottom tabs. */
@Component({
  selector: 'erp-mobile-shell',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, TranslocoPipe, IconComponent],
  styleUrl: './mobile.css',
  template: `
    <div class="m-app">
      <header class="m-top">
        <h1><erp-icon name="scan" [size]="22" />{{ 'scanner.title' | transloco }}</h1>
        <select class="m-select" [attr.aria-label]="'scanner.warehouse' | transloco" [value]="wh.id() ?? ''" (change)="wh.choose($any($event.target).value || null)">
          @if (!wh.id()) {
            <option value="">{{ 'scanner.chooseWarehouse' | transloco }}</option>
          }
          @for (o of wh.options(); track o.value) {
            <option [value]="o.value" [selected]="o.value === wh.id()">{{ o.label }}</option>
          }
        </select>
        <a class="m-btn icon" routerLink="/home" [attr.aria-label]="'scanner.desktop' | transloco"><erp-icon name="home" [size]="20" /></a>
      </header>
      <main class="m-main" id="main">
        @if (wh.failed()) {
          <p class="m-msg bad" role="alert">{{ 'scanner.warehousesFailed' | transloco }}</p>
        }
        <router-outlet />
      </main>
      <nav class="m-nav" [attr.aria-label]="'scanner.nav' | transloco">
        <a routerLink="/m/tasks" routerLinkActive="on"><erp-icon name="list" [size]="22" />{{ 'scanner.tab.tasks' | transloco }}</a>
        <a routerLink="/m/scan" routerLinkActive="on"><erp-icon name="search" [size]="22" />{{ 'scanner.tab.lookup' | transloco }}</a>
        <a routerLink="/m/count" routerLinkActive="on"><erp-icon name="check" [size]="22" />{{ 'scanner.tab.count' | transloco }}</a>
      </nav>
    </div>
  `,
})
export class MobileShellComponent {
  protected readonly wh = inject(WmsWarehouse);

  constructor() {
    this.wh.load();
  }
}
