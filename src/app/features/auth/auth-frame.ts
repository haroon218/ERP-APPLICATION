import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import { LANGUAGES } from '../../core/i18n/languages';
import { LanguageService } from '../../core/i18n/language.service';

const FROM: [string, number][] = [['sale', 60], ['purchase', 160], ['production', 260], ['expense', 360], ['payRun', 460]];
const TO: [string, number][] = [['stock', 60], ['customers', 160], ['ledger', 260], ['cash', 360], ['reports', 460]];
/** Which entry lands in which book, with the colour of its cord and when it is drawn. */
const CORDS: [number, number, string, number][] = [
  [60, 160, '#6f97ff', 0],
  [160, 60, '#f3b14b', 1.6],
  [260, 260, '#b39bfa', 3.1],
  [360, 460, '#ec92d2', 4.4],
  [460, 360, '#5bbcf5', 5.9],
];

/** Frame of every sign-in screen: the form on one side, on the other what the product does with an entry. */
@Component({
  selector: 'erp-auth-frame',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslocoPipe],
  template: `
    <section class="side">
      <header>
        <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
          <rect width="32" height="32" rx="7" fill="var(--brand-500)" />
          <path d="M8 23V13M14 23V9M20 23v-7M26 23V11" fill="none" stroke="var(--on-brand)" stroke-width="2.8" stroke-linecap="round" />
        </svg>
        <b>{{ 'auth.product' | transloco }}</b>
      </header>
      <main><ng-content /></main>
      <footer>
        @for (l of languages; track l.id) {
          <button type="button" [attr.aria-pressed]="l.id === language.lang()" (click)="language.use(l.id)">{{ l.label }}</button>
        }
      </footer>
    </section>
    <section class="board" aria-hidden="true">
      <div>
        <h2>{{ 'auth.boardTitle' | transloco }}</h2>
        <p>{{ 'auth.boardText' | transloco }}</p>
      </div>
      <svg viewBox="0 0 720 520" dir="ltr">
        @for (c of cords; track c.d) {
          <path class="cord" pathLength="1" [attr.d]="c.d" [attr.stroke]="c.color" [style.animation-delay]="c.delay" />
        }
        @for (j of from; track j[0]) {
          <g [attr.transform]="'translate(0 ' + j[1] + ')'">
            <rect x="0" y="-21" width="186" height="42" rx="7" />
            <circle cx="186" r="8" /><circle class="hole" cx="186" r="3" />
            <text x="88" y="5">{{ 'auth.from.' + j[0] | transloco }}</text>
          </g>
        }
        @for (j of to; track j[0]) {
          <g [attr.transform]="'translate(534 ' + j[1] + ')'">
            <rect x="0" y="-21" width="186" height="42" rx="7" />
            <circle r="8" /><circle class="hole" r="3" />
            <text x="98" y="5">{{ 'auth.to.' + j[0] | transloco }}</text>
          </g>
        }
      </svg>
    </section>
  `,
  styles: `
    :host {
      display: grid;
      grid-template-columns: minmax(420px, 5fr) 7fr;
      min-height: 100dvh;
      background: var(--surface);
    }
    .side {
      display: grid;
      grid-template-rows: auto 1fr auto;
      padding: 30px clamp(24px, 4vw, 56px);
    }
    header {
      display: flex;
      align-items: center;
      gap: 11px;
      font-size: 16px;
    }
    b {
      font-weight: 600;
    }
    main {
      align-self: center;
      justify-self: center;
      width: 100%;
      max-width: 380px;
      padding: 32px 0;
    }
    footer {
      display: flex;
      gap: 16px;
    }
    footer button {
      padding: 2px 0;
      border: 0;
      background: none;
      color: var(--text-muted);
      font: inherit;
      cursor: pointer;
    }
    footer button[aria-pressed='true'] {
      color: var(--text);
      font-weight: 600;
    }
    .board {
      display: grid;
      align-content: center;
      gap: clamp(28px, 6vh, 64px);
      overflow: hidden;
      padding: clamp(28px, 4.5vw, 72px);
      background: var(--rail);
      color: #fff;
    }
    h2 {
      max-width: 18ch;
      margin: 0;
      font-size: clamp(26px, 2.7vw, 40px);
      line-height: 1.16;
      font-weight: 600;
      letter-spacing: -0.022em;
      text-wrap: balance;
    }
    p {
      max-width: 52ch;
      margin: 16px 0 0;
      font-size: 15.5px;
      line-height: 1.5;
      color: #c4cfe6;
    }
    .board svg {
      width: 100%;
      max-width: 760px;
    }
    .board rect {
      fill: rgb(255 255 255 / 0.06);
      stroke: rgb(255 255 255 / 0.16);
    }
    .board circle {
      fill: #c3cfeb;
    }
    .board .hole {
      fill: var(--rail);
    }
    .board text {
      fill: #e3e9f7;
      font: 500 15.5px var(--font);
      text-anchor: middle;
    }
    .cord {
      fill: none;
      stroke-width: 6;
      stroke-linecap: round;
      stroke-dasharray: 1;
      stroke-dashoffset: 1;
      animation: patch 14s cubic-bezier(0.6, 0, 0.2, 1) infinite backwards;
    }
    @keyframes patch {
      0% {
        stroke-dashoffset: 1;
      }
      8%,
      72% {
        stroke-dashoffset: 0;
      }
      80%,
      100% {
        stroke-dashoffset: -1;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .cord {
        animation: none;
        stroke-dashoffset: 0;
      }
    }
    @media (max-width: 900px) {
      :host {
        grid-template-columns: minmax(0, 1fr);
      }
      .board {
        display: none;
      }
      .side {
        padding: 22px;
      }
      main {
        align-self: start;
      }
    }
  `,
})
export class AuthFrameComponent {
  protected readonly language = inject(LanguageService);
  protected readonly languages = LANGUAGES;
  protected readonly from = FROM;
  protected readonly to = TO;
  protected readonly cords = CORDS.map(([a, b, color, t]) => ({ d: `M192 ${a}C340 ${a} 380 ${b} 528 ${b}`, color, delay: `${t}s` }));
}
