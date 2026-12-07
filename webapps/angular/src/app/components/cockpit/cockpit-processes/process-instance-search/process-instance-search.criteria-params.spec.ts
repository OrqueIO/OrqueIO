import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { CockpitService, MultiValueFilter } from '../../../../services/cockpit.service';
import { stateBodyFragment } from '../../../../services/historic-query-bodies';

const HISTORY_PARAMETERS: Set<string> = (() => {
  const dto = readFileSync(join(__dirname,
    '../../../../../../../../engine-rest/engine-rest/src/main/java/io/orqueio/bpm/engine/rest/dto/history/HistoricProcessInstanceQueryDto.java'
  ), 'utf-8');
  const names = [...dto.matchAll(/@OrqueioQueryParam\((?:value\s*=\s*)?"([^"]+)"/g)].map(m => m[1]);
  return new Set([...names, 'sorting']);
})();

describe('Search Instances: every criterion of the menu is a real REST parameter', () => {
  const service = CockpitService.prototype as any;
  const build = (filters: MultiValueFilter[], vn = false, vv = false): any[] =>
    service.buildPayloadVariants.call({}, filters, vn, vv);

  const CASES: Array<{ pill: MultiValueFilter; expected: Record<string, unknown> }> = [
    { pill: { field: 'businessKey', values: ['GOLD'] }, expected: { processInstanceBusinessKeyLike: '%GOLD%' } },
    { pill: { field: 'instanceId', values: ['pi-1', 'pi-2'] }, expected: { processInstanceIds: ['pi-1', 'pi-2'] } },
    { pill: { field: 'state', values: ['active'] }, expected: { active: true, unfinished: true } },
    { pill: { field: 'state', values: ['suspended'] }, expected: { suspended: true, unfinished: true } },
    { pill: { field: 'state', values: ['completed'] }, expected: { completed: true, finished: true } },
    { pill: { field: 'processDefinition', values: ['invoice'] }, expected: { processDefinitionKeyIn: ['invoice'] } },
    { pill: { field: 'processDefinition', values: [], processDefinitionIds: ['invoice:2:x'] }, expected: { processDefinitionIdIn: ['invoice:2:x'] } },
    { pill: { field: 'withIncidents', values: [] }, expected: { withIncidents: true } },
    { pill: { field: 'startedAfter', values: ['2026-01-01T00:00:00.000+0100'] }, expected: { startedAfter: '2026-01-01T00:00:00.000+0100' } },
    { pill: { field: 'startedBefore', values: ['2026-01-31T23:59:59.000+0100'] }, expected: { startedBefore: '2026-01-31T23:59:59.000+0100' } },
    { pill: { field: 'finishedAfter', values: ['2026-02-01T00:00:00.000+0100'] }, expected: { finishedAfter: '2026-02-01T00:00:00.000+0100' } },
    { pill: { field: 'finishedBefore', values: ['2026-02-28T23:59:59.000+0100'] }, expected: { finishedBefore: '2026-02-28T23:59:59.000+0100' } },
    {
      pill: { field: 'variables', values: [], variableLines: [{ variableName: 'amount', variableOperator: 'gt', values: ['100'] }] },
      expected: { variables: [{ name: 'amount', operator: 'gt', value: 100 }] }
    }
  ];

  it.each(CASES)('$pill.field $pill.values', ({ pill, expected }) => {
    const [body] = build([pill]);
    expect(body).toEqual(expect.objectContaining(expected));
    for (const key of Object.keys(body)) {
      expect(HISTORY_PARAMETERS, `unknown REST parameter "${key}"`).toContain(key);
    }
  });

  it('the ignore-case options are real parameters too', () => {
    const [body] = build([CASES[CASES.length - 1].pill], true, true);
    expect(body).toEqual(expect.objectContaining({ variableNamesIgnoreCase: true, variableValuesIgnoreCase: true }));
    for (const key of Object.keys(body)) {
      expect(HISTORY_PARAMETERS).toContain(key);
    }
  });

  it('several states: the per-state bodies (terminated = externally or internally) use real parameters', () => {
    for (const state of ['active', 'suspended', 'completed', 'terminated']) {
      for (const fragment of stateBodyFragment(state)) {
        for (const key of Object.keys(fragment)) {
          expect(HISTORY_PARAMETERS, `unknown REST parameter "${key}" for ${state}`).toContain(key);
        }
      }
    }
  });
});
