import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { QtyPipe } from '../../shared/pipes/format.pipes';
import {
  BadgeComponent,
  ButtonComponent,
  CardComponent,
  DialogComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  FormFieldComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
  SkeletonComponent,
} from '../../shared/ui';
import { loadState, today } from '../../shared/util/load';
import { submitState } from '../../shared/util/submit';
import { KIT_STATUS } from './kits.page';
import { PickTasksComponent } from './pick-tasks';
import { Kit, WmsApi, WmsItems, WmsTask } from './wms.api';

/** One kit: its pick tasks, and putting it together when every part is picked. */
@Component({
  selector: 'erp-kit-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    QtyPipe,
    BadgeComponent,
    ButtonComponent,
    CardComponent,
    DialogComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    FormFieldComponent,
    InputComponent,
    PageHeaderComponent,
    ProblemNoteComponent,
    SkeletonComponent,
    PickTasksComponent,
  ],
  template: `
    @if (kit.error(); as err) {
      <erp-page-header title="Kit" back="/warehouse/kits" backLabel="Kits" />
      <erp-error-state [problem]="err" (retry)="load()" />
    } @else if (!kit.data()) {
      <erp-page-header title="Kit" back="/warehouse/kits" backLabel="Kits" />
      <erp-card><erp-skeleton [lines]="5" height="24px" /></erp-card>
    } @else {
      @let k = kit.data()!;
      <erp-page-header [title]="k.doc_no" [subtitle]="name()" back="/warehouse/kits" backLabel="Kits">
        <erp-badge header-badge [tone]="status(k).tone">{{ status(k).label }}</erp-badge>
        @if (canComplete && k.status === 'picking') {
          <button erp-button variant="primary" type="button" data-complete-kit [disabled]="!picked()" (click)="ask()">Put together</button>
        }
      </erp-page-header>
      <div class="kpis">
        <div><b>{{ k.qty | qty }}</b><span>Kits to make</span></div>
        <div [class.good]="picked()"><b>{{ doneTasks() }} of {{ (tasks.data() ?? []).length }}</b><span>Parts picked</span></div>
        <div><b>{{ k.assembly_doc_no || 'Not yet' }}</b><span>Assembly</span></div>
      </div>
      @if (k.status === 'picking' && tasks.data() && !picked()) {
        <div class="note note-info">Confirm every pick below. The kit can be put together when all parts are at the staging bin.</div>
      }
      <erp-card title="Parts" [flush]="true">
        @if (tasks.error(); as err) {
          <erp-error-state [problem]="err" (retry)="load()" />
        } @else if (!tasks.data()) {
          <div class="pad"><erp-skeleton [lines]="3" height="24px" /></div>
        } @else if (!tasks.data()!.length) {
          <erp-empty-state title="No pick tasks" message="The picks of an old kit are no longer listed." />
        } @else {
          <erp-pick-tasks [warehouseId]="k.warehouse_id" [tasks]="tasks.data()!" (changed)="load()" />
        }
      </erp-card>
      <p><a class="text-link" [routerLink]="['/items', k.kit_item_id]" [queryParams]="{ tab: 'stock' }">Stock of {{ name() }}</a></p>
    }

    <erp-dialog title="Put the kit together" [(visible)]="open">
      <div class="doc-stack">
        <erp-problem-note [problem]="submit.problem()" />
        <p class="flat">The parts leave stock and {{ (kit.data()?.qty ?? '0') | qty }} {{ name() }} come in at the staging bin.</p>
        <erp-form-field label="Date"><erp-input type="date" [(value)]="date" ariaLabel="Date" /></erp-form-field>
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="open.set(false)">Go back</button>
        <button erp-button variant="primary" type="button" data-confirm-kit [loading]="submit.saving()" (click)="complete()">Put together</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .pad {
      padding: var(--sp-4);
    }
    .note {
      margin-block-end: var(--sp-4);
    }
    .flat {
      margin: 0;
    }
  `,
})
export class KitPage {
  private readonly api = inject(WmsApi);
  private readonly items = inject(WmsItems);
  private readonly toast = inject(ToastService);
  readonly id = input.required<string>();
  protected readonly canComplete = inject(AuthStore).can('mfg.assembly.create');

  protected readonly kit = loadState<Kit>();
  protected readonly tasks = loadState<WmsTask[]>();
  protected readonly name = computed(() => this.items.byId()[this.kit.data()?.kit_item_id ?? '']?.name ?? '');
  protected readonly doneTasks = computed(() => (this.tasks.data() ?? []).filter((t) => t.status === 'done').length);
  protected readonly picked = computed(() => {
    const live = (this.tasks.data() ?? []).filter((t) => t.status !== 'cancelled');
    return live.length > 0 && live.every((t) => t.status === 'done');
  });
  protected readonly open = signal(false);
  protected readonly date = signal(today());
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      this.id();
      this.load();
    });
  }

  protected status(k: Kit): (typeof KIT_STATUS)[string] {
    return KIT_STATUS[k.status] ?? { label: k.status, tone: 'neutral' };
  }

  protected load(): void {
    this.kit.run(this.api.kit(this.id()), (k) => {
      this.items.need([k.kit_item_id]);
      this.tasks.run(this.api.picksOf(k.warehouse_id, k.id));
    });
  }

  protected ask(): void {
    this.submit.reset();
    this.date.set(today());
    this.open.set(true);
  }

  protected complete(): void {
    this.submit.run(
      (key) => this.api.completeKit(this.id(), this.date(), key),
      (k) => {
        this.open.set(false);
        this.toast.success(`${k.doc_no} is put together`, k.assembly_doc_no);
        this.load();
      },
    );
  }
}
