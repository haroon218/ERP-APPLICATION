import { eventLabel, ruleBody, ruleFormProblem } from './notification-rules.page';

describe('notification rule form', () => {
  const f = { name: ' Low soap ', event: 'inventory.stock.low', role: 'manager', emails: '', field: '', op: 'eq', value: '' };

  it('names an event without its template part', () => {
    expect(eventLabel('Low stock: {{item.name}}')).toBe('Low stock');
    expect(eventLabel('Scheduled report {{status}}: {{name}}')).toBe('Scheduled report');
  });

  it('sends the role in the app, and adds e-mail only when addresses are given', () => {
    expect(ruleBody(f)).toEqual({ name: 'Low soap', event_type: 'inventory.stock.low', condition: [], recipients: { role_codes: ['manager'], emails: [] }, channels: ['in_app'] });
    const withMail = ruleBody({ ...f, role: '', emails: 'a@x.pk, b@x.pk', field: 'on_hand', op: 'lt', value: ' 5 ' }) as { channels: string[]; condition: unknown[]; recipients: { emails: string[] } };
    expect(withMail.channels).toEqual(['in_app', 'email']);
    expect(withMail.recipients.emails).toEqual(['a@x.pk', 'b@x.pk']);
    expect(withMail.condition).toEqual([{ field: 'on_hand', op: 'lt', value: '5' }]);
  });

  it('wants a name, an event and someone to tell', () => {
    expect(ruleFormProblem({ ...f, name: '' })).not.toBeNull();
    expect(ruleFormProblem({ ...f, event: '' })).not.toBeNull();
    expect(ruleFormProblem({ ...f, role: '' })).toContain('who is told');
    expect(ruleFormProblem(f)).toBeNull();
  });
});
