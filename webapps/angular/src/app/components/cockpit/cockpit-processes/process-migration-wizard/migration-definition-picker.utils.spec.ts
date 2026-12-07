import { describe, it, expect } from 'vitest';
import { ProcessDefinitionStatistics } from '../../../../services/process-definition.service';
import {
  MigrationProcessOption, buildProcessOptions, filterProcessOptions, highlightParts
} from './migration-definition-picker.utils';

function stat(key: string, version: number, instances: number, name?: string): ProcessDefinitionStatistics {
  const definition = { id: `${key}:${version}`, key, name: name as string, version, deploymentId: 'd', suspended: false };
  return { id: definition.id, key, name: name as string, version, suspended: false, instances, failedJobs: 0, incidents: [], definition };
}

describe('migration-definition-picker utils', () => {
  describe('buildProcessOptions (versions and running instances from the statistics already loaded)', () => {
    it('groups the versions by key, counts them and sums the running instances', () => {
      const options = buildProcessOptions([
        stat('order', 1, 2, 'Order'), stat('order', 2, 0, 'Order'), stat('order', 3, 5, 'Order'),
        stat('invoice', 1, 0, 'Invoice')
      ]);
      expect(options).toEqual([
        { key: 'invoice', name: 'Invoice', versionCount: 1, runningInstances: 0 },
        { key: 'order', name: 'Order', versionCount: 3, runningInstances: 7 }
      ]);
    });

    it('takes the name of the latest version, whatever the order of the rows', () => {
      const options = buildProcessOptions([stat('order', 3, 0, 'Order v3'), stat('order', 1, 0, 'Order v1')]);
      expect(options[0].name).toBe('Order v3');
    });

    it('falls back to the key when the process has no name, and sorts by name without case', () => {
      const options = buildProcessOptions([stat('zeta', 1, 0, 'zeta process'), stat('noName', 1, 0), stat('alpha', 1, 0, 'Alpha')]);
      expect(options.map(o => o.name)).toEqual(['Alpha', 'noName', 'zeta process']);
    });

    it('counts missing instance numbers as 0', () => {
      const row = stat('order', 1, 0, 'Order');
      delete (row as Partial<ProcessDefinitionStatistics>).instances;
      expect(buildProcessOptions([row])[0].runningInstances).toBe(0);
    });
  });

  describe('filterProcessOptions', () => {
    const options: MigrationProcessOption[] = [
      { key: 'invoiceProcess', name: 'Invoice Approval', versionCount: 1, runningInstances: 0 },
      { key: 'orderProcess', name: 'Order Handling', versionCount: 3, runningInstances: 4 },
      { key: 'shipping', name: 'Shipping', versionCount: 2, runningInstances: 1 }
    ];

    it('matches the name without case', () => {
      expect(filterProcessOptions(options, 'oRDER hand', 'all', '').map(o => o.key)).toEqual(['orderProcess']);
    });

    it('matches the key too', () => {
      expect(filterProcessOptions(options, 'INVOICEPROC', 'all', '').map(o => o.key)).toEqual(['invoiceProcess']);
    });

    it('ignores leading and trailing spaces and returns everything for an empty search', () => {
      expect(filterProcessOptions(options, '  ship ', 'all', '').map(o => o.key)).toEqual(['shipping']);
      expect(filterProcessOptions(options, '   ', 'all', '')).toHaveLength(3);
    });

    it('"With running instances" keeps only the processes with running instances', () => {
      expect(filterProcessOptions(options, '', 'running', '').map(o => o.key)).toEqual(['orderProcess', 'shipping']);
    });

    it('"Same as source" keeps only the source process', () => {
      expect(filterProcessOptions(options, '', 'same', 'shipping').map(o => o.key)).toEqual(['shipping']);
      expect(filterProcessOptions(options, '', 'same', '')).toEqual([]);
    });

    it('combines the quick filter and the search', () => {
      expect(filterProcessOptions(options, 'process', 'running', '').map(o => o.key)).toEqual(['orderProcess']);
    });
  });

  describe('highlightParts', () => {
    it('returns the whole text unhighlighted without a search', () => {
      expect(highlightParts('Order Handling', '')).toEqual([{ text: 'Order Handling', match: false }]);
    });

    it('highlights every occurrence without case and keeps the original case', () => {
      expect(highlightParts('Order order', 'ORD')).toEqual([
        { text: 'Ord', match: true }, { text: 'er ', match: false },
        { text: 'ord', match: true }, { text: 'er', match: false }
      ]);
    });

    it('highlights nothing when only the key matched', () => {
      expect(highlightParts('Invoice Approval', 'xyz')).toEqual([{ text: 'Invoice Approval', match: false }]);
    });
  });
});
