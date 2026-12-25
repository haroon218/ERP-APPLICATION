import { auditChanges, entityLabel } from './audit-log.page';
import { durationText, jobLabel, jobState } from './job-runs.page';
import { deliveryState } from './webhooks.page';

describe('audit log, background jobs and webhook deliveries', () => {
  it('names a record type in plain words', () => {
    expect(entityLabel('sales.sales_return')).toBe('Sales return');
    expect(entityLabel('other')).toBe('Other');
  });

  it('shows only the changed fields when both sides are known', () => {
    expect(auditChanges({ name: 'A', phone: '1', company_id: 'x' }, { name: 'B', phone: '1', tags: ['v'] })).toEqual([
      { field: 'name', before: 'A', after: 'B' },
      { field: 'tags', before: '', after: '["v"]' },
    ]);
    expect(auditChanges(undefined, { total: '10', note: null })).toEqual([{ field: 'total', before: '', after: '10' }]);
    expect(auditChanges(null, null)).toEqual([]);
  });

  it('describes a job run', () => {
    expect(jobLabel('inventory.expiry_block')).toBe('Expiry block');
    expect(jobState('abandoned').label).toBe('Stopped midway');
    expect(durationText(40)).toBe('1 s');
    expect(durationText(95_000)).toBe('1 min 35 s');
    expect(durationText(undefined)).toBe('');
  });

  it('knows a delivery that arrived', () => {
    expect(deliveryState('succeeded')).toEqual({ label: 'Received', tone: 'success' });
    expect(deliveryState('failed').tone).toBe('danger');
  });
});
