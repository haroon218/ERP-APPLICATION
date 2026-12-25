import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';
import { ProblemDetails, toProblem } from '../core/errors/problem';
import { ProblemNoteComponent } from '../shared/ui/problem-note';
import { dec, formatQty } from '../shared/util/decimal';
import { KitchenTicketLine, KitchenTicketRow, PosApi } from './pos.api';

const open = (l: KitchenTicketLine): boolean => l.status !== 'voided' && l.status !== 'served';

/** What is left to make of a dish. */
export function dishLeft(l: KitchenTicketLine): string {
  return formatQty(dec(l.qty).minus(dec(l.voided_qty || '0')).toString());
}

export interface OrderGroups {
  /** Waiting to be accepted. */
  waiting: KitchenTicketRow[];
  /** With a dish the kitchen refused, which the till has not read. */
  refused: { ticket: KitchenTicketRow; lines: KitchenTicketLine[] }[];
  /** With a dish to hand out. */
  ready: { ticket: KitchenTicketRow; lines: KitchenTicketLine[] }[];
  /** Being cooked, nothing ready yet. */
  cooking: KitchenTicketRow[];
}

export function groupOrders(tickets: KitchenTicketRow[]): OrderGroups {
  const pick = (test: (l: KitchenTicketLine) => boolean) =>
    tickets.map((ticket) => ({ ticket, lines: ticket.lines.filter(test) })).filter((x) => x.lines.length);
  return {
    waiting: tickets.filter((t) => t.state === 'pending' && t.lines.some(open)),
    refused: pick((l) => l.reject_unread),
    ready: pick((l) => l.status === 'ready'),
    cooking: tickets.filter((t) => t.state === 'accepted' && t.lines.some(open) && !t.lines.some((l) => l.status === 'ready')),
  };
}

/** Minutes from now to a time; negative when it has passed. */
export function minutesTo(at: string, now: number): number {
  return Math.round((new Date(at).getTime() - now) / 60000);
}

/** Asks for one of the company's reasons, or another. */
@Component({
  selector: 'pos-reason',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <div class="stack">
      <div class="picks">
        @for (r of reasons(); track r) {
          <button type="button" class="pos-btn" [class.primary]="reason() === r" [attr.aria-pressed]="reason() === r" (click)="reason.set(r)">{{ r }}</button>
        }
      </div>
      <label>
        <span>{{ 'pos.orders.otherReason' | transloco }}</span>
        <input class="pos-input" type="text" maxlength="80" [value]="reasons().includes(reason()) ? '' : reason()" (input)="reason.set($any($event.target).value)" (keydown.enter)="send()" />
      </label>
      @if (askSoldOut()) {
        <label class="check"><input type="checkbox" [checked]="soldOut()" (change)="soldOut.set($any($event.target).checked)" /> {{ 'pos.orders.markSoldOut' | transloco }}</label>
      }
      <button type="button" class="pos-btn primary big" [disabled]="busy() || !reason().trim()" (click)="send()">{{ confirm() }}</button>
    </div>
  `,
  styles: `
    .stack { display: grid; gap: 14px; }
    .picks { display: flex; flex-wrap: wrap; gap: 8px; }
    label { display: grid; gap: 4px; }
    .check { display: flex; align-items: center; gap: 8px; min-block-size: 44px; }
    .big { min-block-size: 52px; }
  `,
})
export class PosReasonComponent {
  readonly reasons = input.required<string[]>();
  readonly confirm = input.required<string>();
  readonly askSoldOut = input(false);
  readonly busy = input(false);
  readonly chosen = output<{ reason: string; soldOut: boolean }>();
  protected readonly reason = signal('');
  protected readonly soldOut = signal(false);

  protected send(): void {
    const reason = this.reason().trim();
    if (reason && !this.busy()) this.chosen.emit({ reason, soldOut: this.soldOut() });
  }
}

/**
 * The till's view of the kitchen: orders waiting to be accepted, dishes the kitchen refused, dishes ready to hand
 * out, and what is cooking. The page polls the board; this shows it and acts on it.
 */
@Component({
  selector: 'pos-order-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ProblemNoteComponent, PosReasonComponent],
  template: `
    <erp-problem-note [problem]="problem()" />
    @if (rejecting(); as t) {
      <p><strong>{{ name(t) }}</strong></p>
      <pos-reason [reasons]="rejectReasons()" [busy]="busy()" [askSoldOut]="canSoldOut()" [confirm]="'pos.orders.reject' | transloco" (chosen)="reject(t, $event)" />
      <button type="button" class="pos-btn back" (click)="rejecting.set(null)">{{ 'pos.orders.back' | transloco }}</button>
    } @else {
      @let g = groups();
      @if (g.waiting.length) {
        <h3>{{ 'pos.orders.waiting' | transloco }}</h3>
        @for (t of g.waiting; track t.id) {
          <article data-waiting>
            <div class="what"><strong>{{ name(t) }}</strong><p>{{ dishes(t.lines) }}</p></div>
            @if (t.can_reject) {
              <button type="button" class="pos-btn" [disabled]="busy()" (click)="rejecting.set(t)">{{ 'pos.orders.reject' | transloco }}</button>
            }
            @if (t.can_accept) {
              <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="accept(t)">{{ 'pos.orders.accept' | transloco }}</button>
            }
          </article>
        }
      }
      @if (g.refused.length) {
        <h3>{{ 'pos.orders.refused' | transloco }}</h3>
        <p class="muted small">{{ 'pos.orders.refusedHint' | transloco }}</p>
        @for (x of g.refused; track x.ticket.id) {
          <article class="bad" data-refused>
            <div class="what">
              <strong>{{ name(x.ticket) }}</strong>
              @for (l of x.lines; track l.id) {
                <p>{{ l.name }}: {{ l.reject_reason }}</p>
              }
            </div>
            <button type="button" class="pos-btn" [disabled]="busy()" (click)="seen(x.lines)">{{ 'pos.orders.ok' | transloco }}</button>
          </article>
        }
      }
      @if (g.ready.length) {
        <h3>{{ 'pos.orders.ready' | transloco }}</h3>
        @for (x of g.ready; track x.ticket.id) {
          <article class="good" data-ready>
            <div class="what"><strong>{{ name(x.ticket) }}</strong><p>{{ dishes(x.lines) }}</p></div>
            <button type="button" class="pos-btn primary" [disabled]="busy()" (click)="serve(x.lines)">{{ 'pos.orders.served' | transloco }}</button>
          </article>
        }
      }
      @if (g.cooking.length) {
        <h3>{{ 'pos.orders.cooking' | transloco }}</h3>
        @for (t of g.cooking; track t.id) {
          <article>
            <div class="what"><strong>{{ name(t) }}</strong><p>{{ dishes(t.lines) }}</p></div>
            @if (t.due_at) {
              @let m = left(t.due_at);
              <span class="small" [class.late]="m < 0">{{ (m < 0 ? 'pos.orders.late' : 'pos.orders.due') | transloco: { n: abs(m) } }}</span>
            }
          </article>
        }
      }
      @if (!g.waiting.length && !g.refused.length && !g.ready.length && !g.cooking.length) {
        <p class="muted">{{ 'pos.orders.none' | transloco }}</p>
      }
    }
  `,
  styles: `
    h3 { margin: 16px 0 6px; font-size: 14px; }
    h3:first-of-type { margin-block-start: 0; }
    article { display: flex; align-items: center; gap: 8px; padding: 10px 12px; margin-block-end: 6px; border: 1px solid var(--border); border-radius: var(--r-md); }
    .what { flex: 1; min-inline-size: 0; }
    .what p { margin: 2px 0 0; overflow-wrap: anywhere; }
    .good { border-color: var(--success); background: var(--success-bg); }
    .bad { border-color: var(--danger); }
    .late { color: var(--danger); font-weight: 600; }
    .back { margin-block-start: 8px; }
  `,
})
export class PosOrderBoardComponent {
  private readonly api = inject(PosApi);
  readonly tickets = input.required<KitchenTicketRow[]>();
  readonly rejectReasons = input<string[]>([]);
  readonly canSoldOut = input(false);
  /** Something changed: the page reads the board again. */
  readonly changed = output<void>();

  protected readonly groups = computed(() => groupOrders(this.tickets()));
  protected readonly rejecting = signal<KitchenTicketRow | null>(null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly abs = Math.abs;

  protected name(t: KitchenTicketRow): string {
    return `#${t.ticket_no} · ${t.table_code || t.label}`;
  }

  protected dishes(lines: KitchenTicketLine[]): string {
    return lines.filter((l) => l.status !== 'voided').map((l) => `${dishLeft(l)} × ${l.name}`).join(', ');
  }

  protected left(at: string): number {
    return minutesTo(at, Date.now());
  }

  protected accept(t: KitchenTicketRow): void {
    void this.run(() => firstValueFrom(this.api.decideTicket(t.id, { action: 'accept' })));
  }

  protected reject(t: KitchenTicketRow, v: { reason: string; soldOut: boolean }): void {
    void this.run(async () => {
      await firstValueFrom(this.api.decideTicket(t.id, { action: 'reject', reason: v.reason, sold_out: v.soldOut }));
      this.rejecting.set(null);
    });
  }

  protected serve(lines: KitchenTicketLine[]): void {
    void this.run(() => firstValueFrom(this.api.moveKitchenLines(lines.map((l) => l.id), 'served')));
  }

  protected seen(lines: KitchenTicketLine[]): void {
    void this.run(() => firstValueFrom(this.api.seenRejects(lines.map((l) => l.id))));
  }

  private async run(fn: () => Promise<unknown>): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      await fn();
    } catch (e: unknown) {
      this.problem.set(toProblem(e));
    } finally {
      this.busy.set(false);
      this.changed.emit();
    }
  }
}
