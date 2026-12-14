import { Plan, planModules } from '../platform/platform.api';
import { toggled } from './modules.page';

const ALL = ['quick_flows', 'pos', 'restaurant', 'manufacturing', 'credit'];

describe('modules within a plan (S2, ADR-0045)', () => {
  it('keeps the order of all modules and leaves out quick flows', () => {
    expect(toggled(ALL, ['credit', 'quick_flows'], 'pos', true)).toEqual(['pos', 'credit']);
    expect(toggled(ALL, ['pos', 'credit'], 'pos', false)).toEqual(['credit']);
    expect(toggled(ALL, ['pos'], 'quick_flows', true)).toEqual(['pos']);
  });

  it('a plan narrows the modules a template switches on', () => {
    const starter: Plan = { id: '1', code: 'starter', name: 'Starter', description: '', limits: { users: 5 }, modules: ['quick_flows', 'pos', 'restaurant'] };
    expect(planModules(starter, ['pos', 'restaurant', 'manufacturing'])).toEqual(['pos', 'restaurant']);
    expect(planModules({ ...starter, modules: [] }, ['pos', 'manufacturing'])).toEqual(['pos', 'manufacturing']);
    expect(planModules(null, ['hr'])).toEqual(['hr']);
  });
});
