import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { AuthStore } from '../core/auth/auth.store';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { IconComponent } from '../shared/ui/icon';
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
  imports: [TranslocoPipe, ProblemNoteComponent, IconComponent],
  template: `
    <div class="kds">
      <header class="bar">
        <button type="button" class="tb" (click)="exit()" [attr.aria-label]="'pos.exit' | transloco" [title]="'pos.exit' | transloco"><erp-icon name="left" class="flip" /></button>
        <strong>{{ 'pos.kds.title' | transloco }}</strong>
        <div class="tabs" role="tablist">
          <button type="button" role="tab" class="st-tab" [attr.aria-selected]="station() === ''" (click)="pick('')">{{ 'pos.kds.all' | transloco }}</button>
          @for (s of stations(); track s.id) {
            <button type="button" role="tab" class="st-tab" [attr.aria-selected]="station() === s.id" (click)="pick(s.id)">{{ s.name }}</button>
          }
        </div>
        <label class="small"><input type="checkbox" [checked]="showServed()" (change)="toggleServed()" /> {{ 'pos.kds.showServed' | transloco }}</label>
        <span class="open"><b>{{ openCount() }}</b> {{ 'pos.kds.open' | transloco }}</span>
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
          <div class="empty"><erp-icon name="pot" [size]="32" /><p>{{ 'pos.kds.empty' | transloco }}</p></div>
        }
      </main>
    </div>
  `,
  styles: `
    .kds { min-block-size: 100dvh; background: var(--bg); color: var(--text); }
    .bar { position: sticky; inset-block-start: 0; z-index: 2; display: flex; gap: 12px; align-items: center; min-block-size: 56px; padding: 6px 12px 6px 8px; background: var(--rail); color: var(--rail-ink); flex-wrap: wrap; }
    .bar strong { color: #fff; font-size: 15px; }
    .tb, .st-tab { min-block-size: 44px; min-inline-size: 44px; border: 0; border-radius: var(--r-md); background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
    .tb { display: grid; place-items: center; }
    .st-tab { padding-inline: 16px; }
    .st-tab:hover, .tb:hover, .st-tab[aria-selected='true'] { background: var(--rail-on); color: #fff; }
    .tabs { display: flex; gap: 4px; flex: 1; flex-wrap: wrap; }
    .bar label { display: flex; align-items: center; gap: 8px; min-block-size: 44px; }
    .open b { color: #fff; font-size: 20px; }
    .cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 12px; padding: 16px; align-items: start; }
    .card { background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--r-lg); overflow: hidden; }
    .card header { display: flex; gap: 10px; align-items: baseline; padding: 10px 14px; background: var(--sunk); border-block-end: 1px solid var(--border); }
    .card header strong { font-size: 20px; }
    .age { margin-inline-start: auto; font-weight: 700; font-variant-numeric: tabular-nums; }
    .card.warn { border-color: var(--warning); }
    .card.warn header { background: var(--warning-bg); color: var(--warning); }
    .card.late { border-color: var(--danger); }
    .card.late header { background: var(--danger); color: var(--surface); }
    ul { list-style: none; margin: 0; padding: 0; }
    li + li { border-block-start: 1px solid var(--border); }
    .dish { inline-size: 100%; min-block-size: 56px; display: flex; gap: 10px; align-items: flex-start; text-align: start; padding: 10px 14px; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer; }
    .dish .q { font-weight: 700; min-inline-size: 1.6em; font-size: 20px; line-height: 1.2; }
    .dish .n { flex: 1; display: flex; flex-direction: column; font-size: 16px; font-weight: 600; }
    .dish small { font-weight: 400; font-size: 13px; }
    .dish .st { font-size: 12px; font-weight: 600; padding: 2px 8px; border-radius: 4px; background: var(--surface-2); color: var(--text-muted); }
    .dish.preparing .st { background: var(--warning-bg); color: var(--warning); }
    .dish.ready .st { background: var(--success-bg); color: var(--success); }
    .dish.served { opacity: 0.55; }
    .dish.voided { text-decoration: line-through; opacity: 0.5; }
    .bump { inline-size: 100%; border-radius: 0; min-block-size: 56px; font-size: 16px; }
    .empty { display: grid; justify-items: center; gap: 12px; padding: 18vh 16px; grid-column: 1 / -1; color: var(--text-muted); }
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
  protected readonly openCount = computed(() => this.tickets().filter((t) => bumpTarget(t.lines)).length);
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
