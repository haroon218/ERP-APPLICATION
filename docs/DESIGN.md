# Screen design guide

One look for the whole product. Tokens are in `src/styles/tokens.css`, shared classes in `src/styles.css`, components in
`src/app/shared/ui` (import from `shared/ui`). PrimeNG is only used inside `shared/ui`.

## Frame
- Navy rail (modules) + white menu (the module's screens, under short headings) + top bar. Pages never draw their own navigation.
- Page ground `--ground`, white panels with a hairline `--border`, radius 8. No shadows on panels, no gradients, no coloured panels.
- One accent, cobalt `--accent`, for the main action, links and selection. Green/amber/red only for state.
- Spacing 4/8/12/16/24. Text 13.5 px, page title 20 px, panel title 14 px. Numbers right-aligned with class `num`.

## Page types
**List.** `erp-page-header` (title, one-line purpose, one primary action) → `.kpis` strip when there are 2–5 numbers worth seeing
first (they filter the list when clicked) → one flush `erp-card` with `.toolbar` (`.search`, `.filter`, `.end`) and `erp-data-grid`.
A row opens its record. Empty state says what the screen is for and offers the first action.

**Record form.** `erp-page-header [back]` → one `erp-card` of `erp-form-section`s (title and help on the left, fields on the right;
`class="full"` spans) → `erp-form-actions` (sticky; Cancel then primary). Fields people rarely need go in a last "More details"
section, closed at first. Short forms (up to about 8 fields) that belong to a list open in a side drawer: `erp-dialog [side]="true"`.
Never put an add-form permanently above its own list: use the list page and a drawer.

**Document entry** (sale, purchase, order…). `.doc-stack` → header fields in a card (party, date, warehouse; the rest under
"More") → line grid card, always one empty line ready → `.doc-split` right column: totals (`.totals`, `.grand`), payment, save.
Keyboard first: Enter moves on, Ctrl+S saves, Alt+N new. After save show the number with Print, Open and New.

**Record detail.** Header with number, status badge and actions (one primary, others secondary, dangerous last) → `.kpis` →
main column (lines, history) + side column (`.facts`, links to related documents).

**Setup.** List on the left or full width, drawer to edit. Switches (`.sw`) for on/off that save at once, checkboxes inside forms.

## Rules
- Load, empty, error and refused states on each screen (`erp-skeleton`, `erp-empty-state`, `erp-error-state`, `erp-problem-note`).
- Ask before anything that cannot be undone; the button says what happens ("Cancel invoice", not "OK").
- Show a control only when `auth.can('…')`; module-only fields disappear with their module (e.g. credit limit without Credit).
- Money and quantities are decimal strings (`big.js`), never floats. Dates as the company writes them.
- Logical CSS (`margin-inline-start`), works in RTL, in dark theme and at 390 px wide without sideways scrolling; wide tables scroll
  inside their panel. Tap targets at least 36 px, 44 px on till and handheld.
- Labels above fields. Plain words: "Vendor bill", not "AP document". Sentence case.
- Text that already comes from a translation file stays there in all three languages (en, ur, ar).
- Component style under 6 kB: use the shared classes first.
