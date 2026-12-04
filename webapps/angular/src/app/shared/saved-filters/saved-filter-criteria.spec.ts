import { describe, it, expect } from 'vitest';
import { MultiValueFilter } from '../../services/cockpit.service';
import { toCommonCriteria, toScreenCriteria } from './saved-filter-criteria';

/**
 * Common format of the saved filters and conversion to the criteria of each screen
 * (Search Instances, step 3 of the migration).
 */
describe('saved filter criteria: common format and conversion', () => {
  const businessKey: MultiValueFilter = { field: 'businessKey', values: ['GOLD'] };
  const variables: MultiValueFilter = {
    field: 'variables', values: [],
    variableLines: [{ variableName: 'amount', variableOperator: 'gt', values: ['100'] }]
  };

  describe('State <-> Active / Suspended instances', () => {
    it('migration -> common: stateActive becomes state = [active]', () => {
      expect(toCommonCriteria([businessKey, { field: 'stateActive', values: [] }])).toEqual([
        businessKey, { field: 'state', values: ['active'] }
      ]);
    });

    it('migration -> common: stateActive + stateSuspended become one state pill', () => {
      expect(toCommonCriteria([
        { field: 'stateSuspended', values: [] }, businessKey, { field: 'stateActive', values: [] }
      ])).toEqual([{ field: 'state', values: ['active', 'suspended'] }, businessKey]);
    });

    it('older filters: uppercase state values are normalized', () => {
      expect(toCommonCriteria([{ field: 'state', values: ['ACTIVE', 'SUSPENDED'] }])).toEqual([
        { field: 'state', values: ['active', 'suspended'] }
      ]);
    });

    it('common -> migration: state = [active] becomes the Active instances pill', () => {
      const result = toScreenCriteria([businessKey, { field: 'state', values: ['active'] }], 'migration');
      expect(result).toEqual({ criteria: [businessKey, { field: 'stateActive', values: [] }], unsupported: [] });
    });

    it('common -> migration: active + suspended become both narrowing pills', () => {
      const result = toScreenCriteria([{ field: 'state', values: ['active', 'suspended'] }], 'migration');
      expect(result.criteria).toEqual([
        { field: 'stateActive', values: [] }, { field: 'stateSuspended', values: [] }
      ]);
      expect(result.unsupported).toEqual([]);
    });

    it('common -> search: the multi-valued state is kept as is', () => {
      const result = toScreenCriteria([{ field: 'state', values: ['active', 'completed'] }], 'search');
      expect(result).toEqual({ criteria: [{ field: 'state', values: ['active', 'completed'] }], unsupported: [] });
    });

    it('round trip migration -> common -> migration is lossless', () => {
      const migration: MultiValueFilter[] = [businessKey, { field: 'stateSuspended', values: [] }, variables];
      const common = toCommonCriteria(migration);
      expect(common).toEqual([businessKey, { field: 'state', values: ['suspended'] }, variables]);
      expect(toScreenCriteria(common, 'migration').criteria).toEqual(migration);
    });

    it('a finished state is not available in the migration (running instances only)', () => {
      const result = toScreenCriteria([{ field: 'state', values: ['active', 'completed', 'terminated'] }], 'migration');
      expect(result.unsupported).toEqual([{ field: 'state', values: ['completed', 'terminated'] }]);
    });
  });

  describe('criteria of one screen only', () => {
    it('Search Instances only: process definition and dates are not available in the migration', () => {
      const result = toScreenCriteria([
        businessKey,
        { field: 'processDefinition', values: ['invoice'] },
        { field: 'startedAfter', values: ['2026-01-01T00:00:00.000+0100'] },
        { field: 'finishedBefore', values: ['2026-02-01T23:59:59.000+0100'] }
      ], 'migration');
      expect(result.unsupported.map(u => u.field)).toEqual(['processDefinition', 'startedAfter', 'finishedBefore']);
    });

    it('migration only: incidents, activity and parent / sub instances are not available in the search', () => {
      const result = toScreenCriteria([
        { field: 'incidentType', values: ['failedJob'] },
        { field: 'activityId', values: ['Task_1'] },
        { field: 'superProcessInstanceId', values: ['pi-1'] },
        { field: 'subProcessInstanceId', values: ['pi-2'] },
        { field: 'incidentId', values: ['i-1'] },
        { field: 'incidentMessage', values: ['boom'] }
      ], 'search');
      expect(result.criteria).toEqual([]);
      expect(result.unsupported.map(u => u.field)).toEqual([
        'incidentType', 'activityId', 'superProcessInstanceId', 'subProcessInstanceId', 'incidentId', 'incidentMessage'
      ]);
    });

    it('identical on both screens: business key, instance id, incidents flag, variables', () => {
      const common: MultiValueFilter[] = [
        businessKey,
        { field: 'instanceId', values: ['pi-1', 'pi-2'] },
        { field: 'withIncidents', values: [] },
        variables
      ];
      expect(toScreenCriteria(common, 'search')).toEqual({ criteria: common, unsupported: [] });
      expect(toScreenCriteria(common, 'migration')).toEqual({ criteria: common, unsupported: [] });
    });
  });

  it('several business keys: available in the search, not in the migration (one business key per runtime query)', () => {
    const common: MultiValueFilter[] = [{ field: 'businessKey', values: ['A', 'B', 'C'] }];
    expect(toScreenCriteria(common, 'search').unsupported).toEqual([]);
    expect(toScreenCriteria(common, 'migration')).toEqual({
      criteria: [],
      unsupported: [{ field: 'businessKey', values: ['B', 'C'] }]
    });
  });

  it('conversion does not modify the stored criteria', () => {
    const stored: MultiValueFilter[] = [{ field: 'state', values: ['active'] }, variables];
    const before = JSON.stringify(stored);
    const result = toScreenCriteria(stored, 'migration');
    result.criteria[1].variableLines![0].values.push('x');
    expect(JSON.stringify(stored)).toBe(before);
  });
});
