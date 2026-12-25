/** Links in tables and side lists of the books screens. Used as the first entry of a component's `styles`. */
export const LINKS = `
  td a:not([erp-button]), li a:not([erp-button]), p a, .lnk { color: var(--brand-500); font-weight: 500; text-decoration: none; }
  td a:not([erp-button]):hover, li a:not([erp-button]):hover, p a:hover, .lnk:hover { text-decoration: underline; }
  erp-tabs { display: block; margin-block-end: var(--sp-4); }
`;
