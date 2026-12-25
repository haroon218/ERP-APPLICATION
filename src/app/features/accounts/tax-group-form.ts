import { ChangeDetectionStrategy, Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { AuthStore } from '../../core/auth/auth.store';
import { ToastService } from '../../core/notify/toast.service';
import { ButtonComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, ProblemNoteComponent, SelectComponent } from '../../shared/ui';
import { submitState } from '../../shared/util/submit';
import { TaxApi, TaxCode, TaxGroup } from './tax.api';

/** Drawer of a tax group: the taxes one document line takes, in the order they are charged. */
@Component({
  selector: 'erp-tax-group-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ButtonComponent, DialogComponent, FormFieldComponent, IconComponent, InputComponent, ProblemNoteComponent, SelectComponent],
  template: `
    <erp-dialog [title]="group() ? 'Group ' + group()!.code : 'New tax group'" [(visible)]="visible" [side]="true" width="460px">
      <div class="form">
        <erp-problem-note [problem]="submit.problem()" />
        <div class="pair">
          <erp-form-field label="Code" [required]="true"><erp-input [(value)]="code" ariaLabel="Group code" /></erp-form-field>
          <erp-form-field label="Name" [required]="true"><erp-input [(value)]="name" ariaLabel="Group name" /></erp-form-field>
        </div>
        <erp-form-field label="Region" hint="Optional, e.g. Punjab for a provincial service tax."><erp-input [(value)]="region" ariaLabel="Region" /></erp-form-field>
        <section>
          <h3>Taxes, in the order they are charged</h3>
          <ol>
            @for (t of chosen(); track t.id; let i = $index) {
              <li>
                <span><b>{{ t.name }}</b> <small>{{ t.code }}{{ t.rate != null ? ' · ' + t.rate + '%' : '' }}{{ t.compound ? ' · on top of the ones before' : '' }}</small></span>
                <button erp-button size="sm" variant="ghost" type="button" [disabled]="i === 0" [attr.aria-label]="'Move ' + t.name + ' up'" (click)="up(i)"><erp-icon name="up" [size]="15" /></button>
                <button erp-button size="sm" variant="ghost" type="button" [attr.aria-label]="'Take ' + t.name + ' out'" (click)="ids.set(without(t.id))"><erp-icon name="x" [size]="15" /></button>
              </li>
            } @empty {
              <li class="muted">No tax yet: a line with this group is not taxed.</li>
            }
          </ol>
          <erp-select [options]="rest()" [value]="null" (valueChange)="add($event)" placeholder="Add a tax" ariaLabel="Add a tax to the group" />
        </section>
        @if (group()) {
          <label class="chk"><button type="button" class="sw" role="switch" [attr.aria-checked]="active()" aria-label="Group in use" (click)="active.set(!active())"><i></i></button> In use</label>
        }
      </div>
      <div dialog-footer>
        <button erp-button type="button" (click)="visible.set(false)">Close</button>
        @if (group() ? canEdit : canCreate) {
          <button erp-button variant="primary" type="button" [disabled]="!code().trim() || !name().trim()" [loading]="submit.saving()" (click)="save()">Save group</button>
        }
      </div>
    </erp-dialog>
  `,
  styles: `
    .form {
      display: grid;
      gap: var(--sp-3);
    }
    .pair {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: var(--sp-3);
    }
    h3 {
      margin: var(--sp-2) 0 6px;
      font-size: 14px;
      font-weight: 600;
    }
    ol {
      margin: 0 0 10px;
      padding: 0;
      list-style: none;
      border: 1px solid var(--border);
      border-radius: var(--r-md);
    }
    li {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 7px 8px 7px 12px;
      border-block-end: 1px solid var(--border);
    }
    li:last-child {
      border: 0;
    }
    li span {
      flex: 1;
    }
    b {
      font-weight: 550;
    }
    small {
      color: var(--text-muted);
    }
    .chk {
      display: flex;
      gap: var(--sp-2);
      align-items: center;
      font-size: 13px;
    }
  `,
})
export class TaxGroupFormComponent {
  private readonly api = inject(TaxApi);
  private readonly toast = inject(ToastService);
  private readonly auth = inject(AuthStore);
  protected readonly canCreate = this.auth.can('acct.tax.create');
  protected readonly canEdit = this.auth.can('acct.tax.edit');
  readonly group = input<TaxGroup | null>(null);
  readonly codes = input<TaxCode[]>([]);
  readonly visible = model(false);
  readonly saved = output<void>();

  protected readonly code = signal('');
  protected readonly name = signal('');
  protected readonly region = signal('');
  protected readonly active = signal(true);
  protected readonly ids = signal<string[]>([]);
  protected readonly submit = submitState();
  protected readonly chosen = computed(() => this.ids().flatMap((id) => this.codes().find((c) => c.id === id) ?? []));
  protected readonly rest = computed(() => this.codes().filter((c) => c.active && c.kind === 'tax' && !this.ids().includes(c.id)).map((c) => ({ value: c.id, label: `${c.name}${c.rate != null ? ` (${c.rate}%)` : ''}` })));

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      const g = this.group();
      untracked(() => {
        this.code.set(g?.code ?? '');
        this.name.set(g?.name ?? '');
        this.region.set(g?.region ?? '');
        this.active.set(g?.active ?? true);
        this.ids.set([...(g?.components ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((c) => c.tax_code_id));
        this.submit.reset();
      });
    });
  }

  protected add(id: string | null): void {
    if (id) this.ids.update((l) => [...l, id]);
  }

  protected without(id: string): string[] {
    return this.ids().filter((x) => x !== id);
  }

  protected up(i: number): void {
    this.ids.update((l) => l.map((x, j) => (j === i - 1 ? l[i] : j === i ? l[i - 1] : x)));
  }

  protected save(): void {
    const g = this.group();
    this.submit.run(
      () => this.api.saveGroup(g, { code: this.code().trim(), name: this.name().trim(), region: this.region().trim(), tax_code_ids: this.ids(), ...(g ? { active: this.active() } : {}) }),
      (r) => {
        this.toast.success(`Group ${r.name} saved`);
        this.visible.set(false);
        this.saved.emit();
      },
    );
  }
}
