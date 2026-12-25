import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoPipe } from '@jsverse/transloco';
import { CardComponent, EmptyStateComponent, IconComponent, PageHeaderComponent } from '../../shared/ui';
import { AuthStore } from '../auth/auth.store';
import { ContextStore } from '../context/context.store';
import { bySub, navForTrade, navGroupKey, navItemKey, navSlug, navSubKey, visibleNav } from './nav';
import { screenIcon } from './nav-icons';

/**
 * Overview of one module (/menu/<id>): every screen the user may open, under its heading, and
 * below them the screens made for other trades, which the side menu leaves out.
 */
@Component({
  selector: 'erp-module-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslocoPipe, CardComponent, EmptyStateComponent, IconComponent, PageHeaderComponent],
  template: `
    @if (group(); as g) {
      <erp-page-header [title]="groupKey(g) | transloco" [subtitle]="'nav.about.' + section() | transloco" />
      <div class="cards">
        @for (s of mine(); track s.sub) {
          <erp-card [title]="(s.sub ? subKey(s.sub) : groupKey(g)) | transloco" [flush]="true">
            <ul>
              @for (i of s.items; track i.route) {
                <li>
                  <a [routerLink]="i.route"><erp-icon [name]="icon(i.route)" /><span>{{ itemKey(i) | transloco }}</span><erp-icon class="flip go" name="right" [size]="15" /></a>
                </li>
              }
            </ul>
          </erp-card>
        }
      </div>
      @if (others().length) {
        <h2>{{ 'shell.moreScreens' | transloco }}</h2>
        <p class="muted">{{ 'shell.otherTrades' | transloco }}</p>
        <ul class="others">
          @for (i of others(); track i.route) {
            <li><a [routerLink]="i.route"><erp-icon [name]="icon(i.route)" [size]="16" />{{ itemKey(i) | transloco }}</a></li>
          }
        </ul>
      }
    } @else {
      <erp-empty-state [title]="'nav.group.home' | transloco"><a routerLink="/home">{{ 'nav.item.dashboard' | transloco }}</a></erp-empty-state>
    }
  `,
  styles: `
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(min(100%, 290px), 1fr));
      gap: var(--sp-4);
      align-items: start;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 6px;
    }
    li a {
      display: flex;
      align-items: center;
      gap: 11px;
      padding: 9px 10px;
      border-radius: 6px;
      color: var(--text);
      font-weight: 500;
      text-decoration: none;
    }
    li a:hover {
      background: var(--brand-50);
      color: var(--brand-500);
    }
    li erp-icon:first-child {
      color: var(--brand-500);
    }
    .go {
      margin-inline-start: auto;
      color: var(--text-disabled);
    }
    h2 {
      margin: var(--sp-6) 0 0;
      font-size: 14.5px;
      font-weight: 600;
    }
    p {
      margin: 2px 0 var(--sp-2);
    }
    .others {
      display: flex;
      flex-wrap: wrap;
      gap: var(--sp-2);
      padding: 0;
    }
    .others a {
      padding: 6px 12px;
      border: 1px solid var(--border);
      background: var(--surface);
    }
  `,
})
export class ModulePage {
  private readonly auth = inject(AuthStore);
  private readonly ctx = inject(ContextStore);
  /** Route parameter: the module's id. */
  readonly section = input('');
  protected readonly itemKey = navItemKey;
  protected readonly groupKey = navGroupKey;
  protected readonly subKey = navSubKey;
  protected readonly icon = screenIcon;

  protected readonly group = computed(() => visibleNav((p) => this.auth.can(p)).find((g) => navSlug(g) === this.section()) ?? null);
  protected readonly mine = computed(() => bySub((this.group()?.items ?? []).filter((i) => navForTrade(i, this.ctx.industry()))));
  protected readonly others = computed(() => (this.group()?.items ?? []).filter((i) => !navForTrade(i, this.ctx.industry())));
}
