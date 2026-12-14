import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatQty } from '../shared/util/decimal';
import { KitchenStation, KitchenStatus, KitchenTicketLine, KitchenTicketRow, PosApi } from './pos.api';

const NEXT: Partial<Record<KitchenStatus, 'preparing' | 'ready' | 'served'>> = { new: 'preparing', preparing: 'ready', ready: 'served' };
const RANK: Record<KitchenStatus, number> = { new: 0, preparing: 1, ready: 2, served: 3, voided: 4 };

/** What a ticket's open dishes move to on Bump: the step after the least advanced one. */
export function bumpTarget(lines: KitchenTicketLine[]): 'preparing' | 'ready' | 'served' | null {
  const open = lines.filter((l) => l.status !== 'served' && l.status !== 'voided');
  if (!open.length) return null;
  const least = open.reduce((a, l) => (RANK[l.status] < RANK[a.status] ? l : a));
  return NEXT[least.status] ?? null;
}

/** Minutes since the ticket came in; amber from 10, red from 20. */
export function ageTone(createdAt: string, now: number): { min: number; tone: '' | 'warn' | 'late' } {
  const min = Math.max(0, Math.floor((now - new Date(createdAt).getTime()) / 60000));
  return { min, tone: min >= 20 ? 'late' : min >= 10 ? 'warn' : '' };
}

/**
 * Kitchen Display (R4, ADR-0041): tickets as cards, oldest first, filtered by station. A tap on a dish moves it
 * one step (new → preparing → ready → served); Bump moves the whole ticket. Refreshes every 5 seconds.
 */
@Component({
  selector: 'erp-kds-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent],
  template: `
    <div class="kds">
      <header class="bar">
        <strong>{{ 'pos.kds.title' | transloco }}</strong>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" class="pos-btn" [class.primary]="station() === ''" [attr.aria-selected]="station() === ''" (click)="pick('')">{{ 'pos.kds.all' | transloco }}</button>
          @for (s of stations(); track s.id) {
            <button type="button" role="tab" class="pos-btn" [class.primary]="station() === s.id" [attr.aria-selected]="station() === s.id" (click)="pick(s.id)">{{ s.name }}</button>
          }
        </div>
        <label class="small"><input type="checkbox" [checked]="showServed()" (change)="toggleServed()" /> {{ 'pos.kds.showServed' | transloco }}</label>
        <button type="button" class="pos-btn" (click)="exit()">{{ 'pos.exit' | transloco }}</button>
      </header>
      <erp-problem-note [problem]="problem()" />
      <main class="cards">
        @for (t of tickets(); track t.id) {
          @let age = ageOf(t);
          <article class="card" [class]="age.tone">
            <header>
              <strong>#{{ t.ticket_no }}</strong>
              <span>{{ t.table_code ? ('pos.tables.table' | transloco: { code: t.table_code }) : t.label || ('pos.orderType.' + (t.order_type || 'takeaway') | transloco) }}</span>
              <span class="age">{{ 'pos.kds.minutes' | transloco: { n: age.min } }}</span>
            </header>
            <ul>
              @for (l of t.lines; track l.id) {
                <li>
                  <button type="button" class="dish" [class]="l.status" [disabled]="!canPrepare() || busy() || l.status === 'served' || l.status === 'voided'" (click)="advance(l)">
                    <span class="q">{{ left(l) }}</span>
                    <span class="n">
                      {{ l.name }}
                      @if (l.detail) {
                        <small>{{ l.detail }}</small>
                      }
                      @if (station() === '' && l.station_name) {
                        <small class="muted">{{ l.station_name }}</small>
                      }
                    </span>
                    <span class="st">{{ 'pos.kds.status.' + l.status | transloco }}</span>
                  </button>
                </li>
              }
            </ul>
            @if (canPrepare() && bump(t); as next) {
              <button type="button" class="pos-btn primary bump" [disabled]="busy()" (click)="bumpTicket(t, next)">{{ 'pos.kds.bump.' + next | transloco }}</button>
            }
          </article>
        } @empty {
          <p class="empty muted">{{ 'pos.kds.empty' | transloco }}</p>
        }
      </main>
    </div>
  `,
  styles: `
    .kds { min-height: 100vh; background: #f2f4f7; }
    .bar { display: flex; gap: 12px; align-items: center; padding: 10px 16px; background: #fff; border-bottom: 1px solid #e4e7ec; flex-wrap: wrap; }
    .tabs { display: flex; gap: 6px; flex: 1; flex-wrap: wrap; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; padding: 16px; align-items: start; }
    .card { background: #fff; border: 2px solid #d0d5dd; border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
    .card.warn { border-color: #f79009; }
    .card.late { border-color: #d92d20; }
    .card header { display: flex; gap: 8px; align-items: baseline; }
    .card header strong { font-size: 20px; }
    .age { margin-inline-start: auto; font-weight: 600; }
    .card.late .age { color: #d92d20; }
    ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
    .dish { width: 100%; display: flex; gap: 8px; align-items: flex-start; text-align: start; padding: 8px; border: 1px solid #e4e7ec; border-radius: 8px; background: #fff; font: inherit; cursor: pointer; }
    .dish .q { font-weight: 700; min-width: 2.2em; font-size: 18px; }
    .dish .n { flex: 1; display: flex; flex-direction: column; font-size: 16px; }
    .dish .st { font-size: 12px; text-transform: uppercase; }
    .dish.preparing { background: #fffaeb; }
    .dish.ready { background: #ecfdf3; }
    .dish.served { opacity: 0.55; }
    .dish.voided { text-decoration: line-through; opacity: 0.5; }
    .bump { width: 100%; }
    .empty { padding: 40px; text-align: center; grid-column: 1 / -1; }
  `,
})
export class KdsPage {
  private readonly api = inject(PosApi);
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);

  protected readonly stations = signal<KitchenStation[]>([]);
  protected readonly station = signal('');
  protected readonly showServed = signal(false);
  protected readonly tickets = signal<KitchenTicketRow[]>([]);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly now = signal(Date.now());
  protected readonly canPrepare = computed(() => this.auth.can('pos.kitchen.prepare'));
  protected readonly bump = (t: KitchenTicketRow) => bumpTarget(t.lines);

  constructor() {
    void this.loadStations();
    void this.load();
    const timer = setInterval(() => {
      this.now.set(Date.now());
      if (!this.busy()) void this.load();
    }, 5000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected ageOf(t: KitchenTicketRow) {
    return ageTone(t.created_at, this.now());
  }

  protected left(l: KitchenTicketLine): string {
    return formatQty(dec(l.qty).minus(dec(l.voided_qty || '0')).toString());
  }

  protected pick(id: string): void {
    this.station.set(id);
    void this.load();
  }

  protected toggleServed(): void {
    this.showServed.set(!this.showServed());
    void this.load();
  }

  private async loadStations(): Promise<void> {
    try {
      this.stations.set((await firstValueFrom(this.api.stations())).filter((s) => s.is_active));
    } catch {
      this.stations.set([]);
    }
  }

  async load(): Promise<void> {
    try {
      this.tickets.set(await firstValueFrom(this.api.kitchenTickets(this.station(), this.showServed())));
      this.problem.set(null);
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    }
  }

  protected async advance(l: KitchenTicketLine): Promise<void> {
    const next = NEXT[l.status];
    if (next) await this.move([l.id], next);
  }

  protected async bumpTicket(t: KitchenTicketRow, next: 'preparing' | 'ready' | 'served'): Promise<void> {
    const ids = t.lines.filter((l) => l.status !== 'voided' && RANK[l.status] < RANK[next]).map((l) => l.id);
    if (ids.length) await this.move(ids, next);
  }

  private async move(ids: string[], status: 'preparing' | 'ready' | 'served'): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.moveKitchenLines(ids, status));
      await this.load();
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected exit(): void {
    void this.router.navigateByUrl('/home');
  }
}
