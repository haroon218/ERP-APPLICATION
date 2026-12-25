import { eventLabel, ruleBody, ruleFormProblem } from './notification-rules.page';

describe('notification rule form', () => {
  const f = { name: ' Low soap ', event: 'inventory.stock.low', roles: ['manager'], people: [], emails: '', conditions: [] };

  it('names an event without its template part', () => {
    expect(eventLabel('Low stock: {{item.name}}')).toBe('Low stock');
    expect(eventLabel('Scheduled report {{status}}: {{name}}')).toBe('Scheduled report');
  });

  it('sends the role in the app, and adds e-mail only when addresses are given', () => {
    expect(ruleBody(f)).toEqual({ name: 'Low soap', event_type: 'inventory.stock.low', condition: [], recipients: { role_codes: ['manager'], user_ids: [], emails: [] }, channels: ['in_app'], title: undefined, body: undefined });
    const withMail = ruleBody({ ...f, roles: [], emails: 'a@x.pk, b@x.pk', conditions: [{ field: 'on_hand', op: 'lt', value: ' 5 ' }, { field: '', op: 'eq', value: 'x' }] }) as { channels: string[]; condition: unknown[]; recipients: { emails: string[] } };
    expect(withMail.channels).toEqual(['in_app', 'email']);
    expect(withMail.recipients.emails).toEqual(['a@x.pk', 'b@x.pk']);
    expect(withMail.condition).toEqual([{ field: 'on_hand', op: 'lt', value: '5' }]);
  });

  it('wants a name, an event and someone to tell', () => {
    expect(Object.keys(ruleFormProblem({ ...f, name: '', event: '' }))).toEqual(['name', 'event_type']);
    expect(ruleFormProblem({ ...f, roles: [] })['recipients']).toContain('who is told');
    expect(ruleFormProblem({ ...f, roles: [], people: ['u1'] })).toEqual({});
    expect(ruleFormProblem(f)).toEqual({});
  });
});
