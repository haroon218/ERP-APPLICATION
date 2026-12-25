import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { DayPipe } from '../../shared/pipes/format.pipes';
import { ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { opt } from '../../shared/util/body';
import { formatMoney } from '../../shared/util/decimal';
import { today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { REMINDER_CHANNELS, Reminder, SalesDocsApi } from '../sales/orders.api';

/** The bill a follow-up is about. */
export interface FollowUpBill {
  open_item_id: string;
  doc_no: string;
  open_amount: string;
}

/** Calls, messages and visits logged against a customer about money owed, and the panel that logs one. */
@Component({
  selector: 'erp-follow-ups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DayPipe, ButtonComponent, CardComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-card title="Follow-ups" [flush]="true">
      @if (canAdd()) {
        <button card-actions erp-button size="sm" type="button" (click)="start(null)">Log a follow-up</button>
      }
      <ul class="rows">
        @for (m of list(); track m.id) {
          <li>
            <div class="grow">
              <strong>{{ channel(m.channel) }}</strong>&ngsp;<span class="muted">{{ m.created_at | day }}</span>
              @if (m.note) {<div>{{ m.note }}</div>}
              @if (m.next_follow_up) {<div class="muted small">Next: {{ m.next_follow_up | day }}</div>}
            </div>
          </li>
        } @empty {
          <li class="muted">{{ canView() ? 'No calls or visits logged yet.' : 'You may log follow-ups but not see the earlier ones.' }}</li>
        }
      </ul>
    </erp-card>

    <erp-dialog title="Log a follow-up" [side]="true" width="420px" [(visible)]="open">
      <form class="doc-stack" id="follow-up" (submit)="$event.preventDefault(); save()" novalidate>
        <p class="about">{{ name() }}@if (bill(); as b) {, bill {{ b.doc_no }}: {{ money(b.open_amount) }} owed}</p>
        <erp-problem-note [problem]="state.problem()" />
        <erp-form-field label="How"><erp-select [options]="channels" [(value)]="how" ariaLabel="Channel" /></erp-form-field>
        <erp-form-field label="What was said"><textarea class="erp-control" rows="3" aria-label="Note" [value]="note()" (input)="note.set($any($event.target).value)"></textarea></erp-form-field>
        <erp-form-field label="Next follow-up" hint="The day you will ask again." [error]="state.errors()['next']"><erp-input type="date" [(value)]="next" ariaLabel="Next follow-up" /></erp-form-field>
      </form>
      <div dialog-footer class="foot">
        <button erp-button type="button" (click)="open.set(false)">Cancel</button>
        <button erp-button variant="primary" type="submit" form="follow-up" [loading]="state.saving()">Save follow-up</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .grow {
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .small {
      font-size: 12.5px;
    }
    .about {
      margin: 0;
      font-weight: 550;
    }
    .foot {
      display: flex;
      justify-content: flex-end;
      gap: var(--sp-2);
    }
  `,
})
export class FollowUpsComponent {
  private readonly api = inject(SalesDocsApi);
  private readonly auth = inject(AuthStore);
  private readonly toast = inject(ToastService);

  readonly partyId = input.required<string>();
  readonly name = input('');

  protected readonly canAdd = computed(() => this.auth.can('sales.reminder.create'));
  protected readonly canView = computed(() => this.auth.can('sales.reminder.view'));
  protected readonly channels = REMINDER_CHANNELS;
  protected readonly money = formatMoney;
  protected readonly list = signal<Reminder[]>([]);
  protected readonly open = signal(false);
  protected readonly bill = signal<FollowUpBill | null>(null);
  protected readonly how = signal<string | null>('call');
  protected readonly note = signal('');
  protected readonly next = signal('');
  protected readonly state = submitState();

  constructor() {
    effect(() => {
      const id = this.partyId();
      untracked(() => this.load(id));
    });
  }

  private load(id: string): void {
    this.list.set([]);
    if (!this.canView()) return;
    this.api.reminders(id).subscribe({ next: (r) => this.list.set(r), error: () => this.list.set([]) });
  }

  protected channel(c: string): string {
    return REMINDER_CHANNELS.find((x) => x.value === c)?.label ?? c;
  }

  /** Opens the panel, about one bill or the whole account. */
  start(bill: FollowUpBill | null): void {
    this.state.reset();
    this.bill.set(bill);
    this.how.set('call');
    this.note.set('');
    this.next.set('');
    this.open.set(true);
  }

  protected save(): void {
    if (!this.state.check(this.next() && this.next() < today() ? { next: 'Choose today or a later day.' } : {})) return;
    this.state.run(
      () => this.api.remind({ party_id: this.partyId(), open_item_id: this.bill()?.open_item_id, channel: this.how() ?? 'call', note: opt(this.note()), next_follow_up: opt(this.next()) }),
      () => {
        this.open.set(false);
        this.toast.success('Follow-up saved');
        this.load(this.partyId());
      },
    );
  }
}
