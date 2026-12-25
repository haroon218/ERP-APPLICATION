/** Links in tables and side lists of the books screens, and segments that scroll on a phone. Used as the first entry of a component's `styles`. */
export const LINKS = `
  td a:not([erp-button]), li a:not([erp-button]), p a, .lnk { color: var(--brand-500); font-weight: 500; text-decoration: none; }
  td a:not([erp-button]):hover, li a:not([erp-button]):hover, p a:hover, .lnk:hover { text-decoration: underline; }
  td a + .muted, td a + erp-badge { margin-inline-start: 6px; }
  td a:not([erp-button]), td a + .muted, .rows li > * { unicode-bidi: isolate; }
  .rows li > b:last-child:not(:first-child), .rows li > a:last-child:not(:first-child), .rows li > .muted:last-child:not(:first-child) { margin-inline-start: auto; }
  .seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
  erp-tabs { display: block; margin-block-end: var(--sp-4); }
`;
