import { fiscalProblem } from './fiscal.page';

describe('fiscal settings (C6)', () => {
  const s = { provider: 'fbr', endpoint: '', pos_id: '123456', is_active: true };
  it('checks the settings before they are saved', () => {
    expect(fiscalProblem(s, 'token', false)).toBeNull();
    expect(fiscalProblem(s, '', true)).toBeNull();
    expect(fiscalProblem(s, '', false)).toContain('access token');
    expect(fiscalProblem({ ...s, is_active: false }, '', false)).toBeNull();
    expect(fiscalProblem({ ...s, pos_id: 'POS-1' }, 'token', false)).toContain('POS ID');
    expect(fiscalProblem({ ...s, provider: 'zatca' }, 'a:b', false)).toContain('ZATCA');
    expect(fiscalProblem({ ...s, endpoint: 'gw.fbr.gov.pk' }, 'token', false)).toContain('http');
    expect(fiscalProblem({ ...s, provider: 'mock', pos_id: '' }, '', false)).toBeNull();
  });
});
