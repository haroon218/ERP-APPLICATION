import { ChangeDetectionStrategy, Component, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { ReportsApi, SavedView } from './reports.api';

/** Names the filters, columns and order now on the screen, for the person or for everyone in the company. */
@Component({
  selector: 'erp-view-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DialogComponent, FormFieldComponent, InputComponent, ProblemNoteComponent],
  template: `
    <erp-dialog [title]="view() ? 'Change view' : 'Save as a view'" [(visible)]="visible" width="440px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <p class="muted">Keeps the filters, the columns shown and the order. A period such as "This month" moves along.</p>
        <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="View name" /></erp-form-field>
        <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="first()" aria-label="Open with this view" (click)="first.set(!first())"><i></i></button> Open this report with this view</label>
        @if (canShare) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="shared()" aria-label="Share" (click)="shared.set(!shared())"><i></i></button> Share with everyone who may open the report</label>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Cancel</button>
        <button erp-button variant="primary" type="button" [disabled]="!name().trim()" [loading]="submit.saving()" (click)="save()">Save view</button>
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    p {
      margin: 0;
      font-size: 13px;
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class ViewFormComponent {
  private readonly api = inject(ReportsApi);
  private readonly toast = inject(ToastService);
  protected readonly canShare = inject(AuthStore).can('reports.view.share');
  readonly report = input.required<string>();
  readonly view = input<SavedView | null>(null);
  readonly config = input.required<SavedView['config']>();
  readonly visible = model(false);
  readonly saved = output<SavedView>();
  protected readonly name = signal('');
  protected readonly shared = signal(false);
  protected readonly first = signal(false);
  protected readonly submit = submitState();

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const v = this.view();
      untracked(() => {
        this.name.set(v?.name ?? '');
        this.shared.set(v?.is_shared ?? false);
        this.first.set(v?.is_default ?? false);
        this.submit.reset();
      });
    });
  }

  protected save(): void {
    this.submit.run(
      () => this.api.saveView(this.report(), this.view(), { name: this.name().trim(), config: this.config(), is_shared: this.shared(), is_default: this.first() }),
      (v) => {
        this.toast.success(`View ${v.name} saved`);
        this.visible.set(false);
        this.saved.emit(v);
      },
    );
  }
}
