import { keyScopes } from './api-keys.page';
import { eventList, webhookProblem } from './webhooks.page';

describe('API keys and webhooks', () => {
  it('gives a key only what its maker holds, and only views for read only', () => {
    const grantable = ['sales.invoice.view', 'sales.invoice.create', 'hr.employee.view'];
    const can = (p: string) => p.startsWith('sales.');
    expect(keyScopes('read', grantable, can)).toEqual(['sales.invoice.view']);
    expect(keyScopes('all', grantable, can)).toEqual(['sales.invoice.view', 'sales.invoice.create']);
  });

  it('reads the events typed, everything when empty', () => {
    expect(eventList(' sales.*,  purchase.bill.posted ')).toEqual(['sales.*', 'purchase.bill.posted']);
    expect(eventList('  ')).toEqual(['*']);
  });

  it('wants a name and an https address', () => {
    expect(webhookProblem('', 'https://a.example')).not.toBeNull();
    expect(webhookProblem('Shop', 'http://a.example')).toContain('https');
    expect(webhookProblem('Shop', 'https://a.example/hook')).toBeNull();
  });
});
