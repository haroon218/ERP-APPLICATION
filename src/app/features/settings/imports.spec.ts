import { IMPORT_KINDS, sampleCsv } from './imports.page';

describe('import sample files', () => {
  it('has one value per column in every sample', () => {
    for (const k of IMPORT_KINDS) {
      const [head, row] = sampleCsv(k.value).trim().split('\n');
      expect(head.split(',').length).withContext(k.value).toBe(row.split(',').length);
      expect(head.startsWith(k.needed.join(','))).withContext(k.value).toBeTrue();
    }
  });
});
