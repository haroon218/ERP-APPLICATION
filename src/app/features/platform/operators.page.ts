import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { ProblemDetails, fieldErrors, toProblem } from '../../core/errors/problem';
import { translator } from '../../core/i18n/translator';
import {
  ButtonComponent,
  CardComponent,
  FormActionsComponent,
  FormFieldComponent,
  FormSectionComponent,
  InputComponent,
  PageHeaderComponent,
  ProblemNoteComponent,
} from '../../shared/ui';
import { MIN_PASSWORD, PlatformApi } from './platform.api';

type Field = 'full_name' | 'email' | 'password';

/** Adds an operator of the platform. The API creates operators but does not list them. */
@Component({
  selector: 'erp-platform-operators-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe, ButtonComponent, CardComponent, FormActionsComponent, FormFieldComponent, FormSectionComponent, InputComponent, PageHeaderComponent, ProblemNoteComponent],
  template: `
    <erp-page-header [title]="'platform.operators.title' | transloco" [subtitle]="'platform.operators.subtitle' | transloco" />
    @if (added(); as name) {
      <erp-card>
        <div role="status">
          <h2>{{ 'platform.operators.saved' | transloco: { name } }}</h2>
          <p class="muted">{{ 'platform.operators.savedHint' | transloco }}</p>
        </div>
        <button erp-button type="button" (click)="added.set('')">{{ 'platform.operators.another' | transloco }}</button>
      </erp-card>
    } @else {
      <form (submit)="$event.preventDefault(); save()" novalidate>
        <erp-problem-note [problem]="problem()" />
        <erp-card [flush]="true">
          <erp-form-section [title]="'platform.operators.add' | transloco" [help]="'platform.operators.addHelp' | transloco">
            <erp-form-field [label]="'platform.operators.name' | transloco" [required]="true" [error]="errors()['full_name']">
              <erp-input [value]="v().full_name" (valueChange)="set('full_name', $event)" [invalid]="!!errors()['full_name']" [ariaLabel]="'platform.operators.name' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.operators.email' | transloco" [required]="true" [error]="errors()['email']">
              <erp-input type="email" [value]="v().email" (valueChange)="set('email', $event)" [invalid]="!!errors()['email']" [ariaLabel]="'platform.operators.email' | transloco" />
            </erp-form-field>
            <erp-form-field [label]="'platform.operators.password' | transloco" [required]="true" [error]="errors()['password']">
              <erp-input type="password" autocomplete="new-password" [value]="v().password" (valueChange)="set('password', $event)" [invalid]="!!errors()['password']" [ariaLabel]="'platform.operators.password' | transloco" />
            </erp-form-field>
          </erp-form-section>
        </erp-card>
        <erp-form-actions>
          <button erp-button variant="primary" type="submit" [loading]="saving()">{{ 'platform.operators.save' | transloco }}</button>
        </erp-form-actions>
      </form>
    }
  `,
  styles: `
    h2 {
      margin: 0;
      font-size: 16px;
      font-weight: 600;
    }
    p {
      margin: 2px 0 var(--sp-4);
    }
  `,
})
export class PlatformOperatorsPage {
  private readonly api = inject(PlatformApi);
  private readonly t = translator('platform');
  protected readonly v = signal<Record<Field, string>>({ full_name: '', email: '', password: '' });
  protected readonly errors = signal<Record<string, string>>({});
  protected readonly problem = signal<ProblemDetails | null>(null);
  protected readonly saving = signal(false);
  protected readonly added = signal('');

  protected set(key: Field, value: string): void {
    this.v.update((v) => ({ ...v, [key]: value }));
    if (this.errors()[key]) this.errors.update(({ [key]: _, ...rest }) => rest);
  }

  protected save(): void {
    if (this.saving()) return;
    const t = this.t();
    const v = { full_name: this.v().full_name.trim(), email: this.v().email.trim().toLowerCase(), password: this.v().password };
    const errors: Record<string, string> = {};
    if (!v.full_name) errors['full_name'] = t('platform.err.required');
    if (!/^\S+@\S+\.\S+$/.test(v.email)) errors['email'] = t('platform.err.email');
    if (v.password.length < MIN_PASSWORD) errors['password'] = t('platform.err.password', { n: MIN_PASSWORD });
    this.errors.set(errors);
    this.problem.set(null);
    if (Object.keys(errors).length) return;
    this.saving.set(true);
    this.api.addOperator(v).subscribe({
      next: (a) => {
        this.saving.set(false);
        this.v.set({ full_name: '', email: '', password: '' });
        this.added.set(a.full_name);
      },
      error: (e: unknown) => {
        const p = toProblem(e);
        this.saving.set(false);
        this.problem.set(p);
        this.errors.set(fieldErrors(p));
      },
    });
  }
}
