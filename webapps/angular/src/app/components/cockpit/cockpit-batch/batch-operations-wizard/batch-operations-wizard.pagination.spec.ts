import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { BatchOperationsWizardComponent } from './batch-operations-wizard';

/**
 * Non-regression of the batch operations instance pagination (shared app-pagination):
 * a new page size is applied and the instances are reloaded with it, the selection is kept.
 * Pure logic through prototype.call(), as in batch-operations-wizard.query.spec.ts.
 */
describe('BatchOperationsWizardComponent - instances pagination (non-regression)', () => {
  const proto = BatchOperationsWizardComponent.prototype as any;

  it.each([10, 25, 50, 100])('a page size of %i is applied and the instances reloaded', size => {
    const selectedIds = new Set(['pi-1', 'pi-12']);
    const stub = { instancesPage: 3, instancesPageSize: 10, selectedIds, loadInstances: vi.fn() };

    proto.onInstancesPageChange.call(stub, { current: 1, size });

    expect(stub.instancesPage).toBe(1);
    expect(stub.instancesPageSize).toBe(size);
    expect(stub.loadInstances).toHaveBeenCalledTimes(1);
    expect(stub.selectedIds).toBe(selectedIds);
    expect([...stub.selectedIds]).toEqual(['pi-1', 'pi-12']);
  });

  it('changing page keeps the page size', () => {
    const stub = { instancesPage: 1, instancesPageSize: 50, loadInstances: vi.fn() };
    proto.onInstancesPageChange.call(stub, { current: 2, size: 50 });

    expect(stub.instancesPage).toBe(2);
    expect(stub.instancesPageSize).toBe(50);
  });

  it('the template binds the page size and the page change of the instance list', () => {
    const html = readFileSync(join(__dirname, 'batch-operations-wizard.html'), 'utf-8');
    expect(html).toContain('[size]="instancesPageSize"');
    expect(html).toContain('(pageChange)="onInstancesPageChange($event)"');
  });
});
