import { paperName, templateProblem } from './print-templates.page';

describe('print layouts', () => {
  it('names the papers in plain words', () => {
    expect(paperName('thermal80')).toBe('Receipt roll 80 mm');
    expect(paperName('b5')).toBe('b5');
  });

  it('wants a name and a layout', () => {
    expect(templateProblem('', '<p>x</p>')).toContain('name');
    expect(templateProblem('Ours', '  ')).toContain('empty');
    expect(templateProblem('Ours', '<p>x</p>')).toBeNull();
  });
});
