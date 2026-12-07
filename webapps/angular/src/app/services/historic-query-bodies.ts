import type { MultiValueFilter } from './cockpit.service';

/**
 * Historic process instance query bodies for a set of criteria: the single place where criteria
 * become POST /history/process-instance bodies. Used by the instance lists (CockpitService global
 * search) and by the batch operations, so that an execution selects what the list shows.
 *
 * Every criterion is native: activityIdIn, incidentIdIn, and the multi-value criteria in OR groups
 * (orQueries: the conditions of one group are ORed, the groups are ANDed with the main query).
 * The only exception is a criterion with several business keys: the engine allows one LIKE per
 * query object, so each business key gets its own body.
 */

/** A variable value as the engine compares it: booleans, null and numbers typed, "like" wrapped in %. */
export function parseVariableValue(raw: string, operator: string): any {
  if (operator === 'like') {
    return raw.includes('%') ? raw : `%${raw}%`;
  }
  if (raw.toLowerCase() === 'true')  return true;
  if (raw.toLowerCase() === 'false') return false;
  if (raw === 'NULL') return null;
  const trimmed = raw.trim();
  if (trimmed !== '') {
    const n = Number(trimmed);
    if (!isNaN(n)) return n;
  }
  return raw;
}

/** A LIKE pattern matching the text anywhere, with % and _ of the text taken literally. */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, '\\$&')}%`;
}

const ALL_STATE_VALUES = new Set<string>(['active', 'suspended', 'completed', 'terminated']);

const SORTING = [
  { sortBy: 'startTime', sortOrder: 'desc' },
  { sortBy: 'instanceId', sortOrder: 'asc' }
];

export function isExhaustiveStateSelection(stateValues: string[]): boolean {
  return stateValues.length === ALL_STATE_VALUES.size && stateValues.every(v => ALL_STATE_VALUES.has(v));
}

/** One native flag for two states the engine can query together, or null. */
export function resolveNativeStateFlag(stateValues: string[]): string | null {
  const sorted = [...stateValues].sort().join(',');
  if (sorted === 'active,suspended') return 'unfinished';
  if (sorted === 'completed,terminated') return 'finished';
  return null;
}


export function stateBodyFragment(stateVal: string): Record<string, unknown>[] {
  switch (stateVal) {
    case 'active':    return [{ active: true, unfinished: true }];
    case 'suspended': return [{ suspended: true, unfinished: true }];
    case 'completed': return [{ completed: true, finished: true }];
    case 'terminated': return [
      { finished: true, externallyTerminated: true },
      { finished: true, internallyTerminated: true }
    ];
    default: return [];
  }
}


export function stateOrGroup(stateValues: string[]): Record<string, unknown> {
  const group: Record<string, unknown> = {};
  for (const state of stateValues) {
    if (state === 'active') group['active'] = true;
    if (state === 'suspended') group['suspended'] = true;
    if (state === 'completed') group['completed'] = true;
    if (state === 'terminated') {
      group['externallyTerminated'] = true;
      group['internallyTerminated'] = true;
    }
  }
  return group;
}

interface VariableCondition { name: string; op: string; values: string[]; vvIgnoreCase: boolean; }

export function buildPayloadVariants(
  filters: MultiValueFilter[],
  variableNamesIgnoreCase = false,
  variableValuesIgnoreCase = false
): any[] {
  const base: any = {};
  const bkValues: string[] = [];
  const variables = new Map<string, VariableCondition>();
  const addVariable = (name: string, op: string, values: string[]) => {
    const key = `${name}::${op}`;
    const existing = variables.get(key);
    if (existing) {
      for (const v of values) if (!existing.values.includes(v)) existing.values.push(v);
    } else {
      variables.set(key, { name, op, values: [...values], vvIgnoreCase: op === 'like' || variableValuesIgnoreCase });
    }
  };

  for (const filter of filters) {
    switch (filter.field) {
      case 'businessKey':
        filter.values.forEach(v => bkValues.push(v));
        break;
      case 'instanceId':
        if (filter.values.length > 0) base.processInstanceIds = filter.values;
        break;
      case 'state':
        if (filter.values.length === 1) {
          switch (filter.values[0]) {
            case 'active':     base.active = true; base.unfinished = true; break;
            case 'suspended':  base.suspended = true; base.unfinished = true; break;
            case 'completed':  base.completed = true; base.finished = true; break;
            case 'terminated': base.finished = true; break;
            case 'unfinished': base.unfinished = true; break;
            case 'finished':   base.finished = true; break;
          }
        }
        break;
      case 'withIncidents':
        base.withIncidents = true;
        break;
      case 'withJobsRetrying':
        base.withJobsRetrying = true;
        break;
      case 'processDefinition':
        if (filter.values.length > 0) base.processDefinitionKeyIn = filter.values;
        if (filter.processDefinitionIds?.length) base.processDefinitionIdIn = filter.processDefinitionIds;
        break;
      case 'startedAfter':
        if (filter.values[0]) base.startedAfter = filter.values[0];
        break;
      case 'startedBefore':
        if (filter.values[0]) base.startedBefore = filter.values[0];
        break;
      case 'finishedAfter':
        if (filter.values[0]) base.finishedAfter = filter.values[0];
        break;
      case 'finishedBefore':
        if (filter.values[0]) base.finishedBefore = filter.values[0];
        break;
      case 'superProcessInstanceId':
        if (filter.values[0]) base.superProcessInstanceId = filter.values[0];
        break;
      case 'subProcessInstanceId':
        if (filter.values[0]) base.subProcessInstanceId = filter.values[0];
        break;
      case 'incidentId':
        if (filter.values.length > 0) base.incidentIdIn = [...filter.values];
        break;
      case 'incidentType':
        if (filter.values[0]) base.incidentType = filter.values[0];
        break;
      case 'incidentMessage':
        if (filter.values[0]) base.incidentMessageLike = containsPattern(filter.values[0]);
        break;
      case 'activityId':
        if (filter.values.length > 0) base.activityIdIn = [...filter.values];
        break;
      case 'variable':
        if (filter.variableName && filter.values.length > 0) {
          addVariable(filter.variableName, filter.variableOperator || 'eq', filter.values);
        }
        break;
      case 'variables':
        for (const line of filter.variableLines ?? []) {
          if (!line.variableName || line.values.length === 0) continue;
          addVariable(line.variableName, line.variableOperator || 'eq', line.values);
        }
        break;
    }
  }

  if (variableNamesIgnoreCase) base.variableNamesIgnoreCase = true;
  if (variableValuesIgnoreCase) base.variableValuesIgnoreCase = true;

  const mainVariables: any[] = [];
  const orGroups: any[] = [];
  let mainValuesIgnoreCase = false;
  for (const v of variables.values()) {
    const conditions = v.values.map(value => ({ name: v.name, operator: v.op, value: parseVariableValue(value, v.op) }));
    if (conditions.length === 1) {
      mainVariables.push(conditions[0]);
      mainValuesIgnoreCase ||= v.vvIgnoreCase;
    } else {
      const group: any = { variables: conditions };
      if (variableNamesIgnoreCase) group.variableNamesIgnoreCase = true;
      if (v.vvIgnoreCase) group.variableValuesIgnoreCase = true;
      orGroups.push(group);
    }
  }
  if (mainVariables.length > 0) base.variables = mainVariables;
  if (mainValuesIgnoreCase) base.variableValuesIgnoreCase = true;
  if (orGroups.length > 0) base.orQueries = orGroups;

  const keys: Array<string | null> = bkValues.length > 0 ? bkValues : [null];
  return keys.map(bk => {
    const body = JSON.parse(JSON.stringify(base));
    if (bk !== null) body.processInstanceBusinessKeyLike = containsPattern(bk);
    body.sorting = SORTING.map(s => ({ ...s }));
    return body;
  });
}

export function buildPerStateBodies(
  filters: MultiValueFilter[],
  statePill: MultiValueFilter,
  variableNamesIgnoreCase: boolean,
  variableValuesIgnoreCase: boolean
): any[] {
  const otherFilters = filters.filter(f => f.field !== 'state');
  const baseVariants = buildPayloadVariants(otherFilters, variableNamesIgnoreCase, variableValuesIgnoreCase);
  return statePill.values.flatMap(
    stateVal => stateBodyFragment(stateVal).flatMap(
      flags => baseVariants.map(variant => ({ ...variant, ...flags }))
    )
  );
}

export interface HistoricQueryPlan {

  bodies: Record<string, unknown>[];
}

export function historicQueryPlan(
  filters: MultiValueFilter[],
  variableNamesIgnoreCase = false,
  variableValuesIgnoreCase = false
): HistoricQueryPlan {
  const statePill = filters.find(f => f.field === 'state');
  const others = filters.filter(f => f.field !== 'state');
  if (!statePill) {
    return { bodies: buildPayloadVariants(filters, variableNamesIgnoreCase, variableValuesIgnoreCase) };
  }
  if (isExhaustiveStateSelection(statePill.values)) {
    return { bodies: buildPayloadVariants(others, variableNamesIgnoreCase, variableValuesIgnoreCase) };
  }
  if (statePill.values.length > 1 || statePill.values[0] === 'terminated') {
    const nativeFlag = resolveNativeStateFlag(statePill.values);
    if (nativeFlag) {
      return { bodies: buildPayloadVariants([{ field: 'state', values: [nativeFlag] }, ...others], variableNamesIgnoreCase, variableValuesIgnoreCase) };
    }
    const group = stateOrGroup(statePill.values);
    return {
      bodies: buildPayloadVariants(others, variableNamesIgnoreCase, variableValuesIgnoreCase)
        .map(body => ({ ...body, orQueries: [...(body.orQueries ?? []), group] }))
    };
  }
  return { bodies: buildPayloadVariants(filters, variableNamesIgnoreCase, variableValuesIgnoreCase) };
}

export function intersectionBody(bodies: Record<string, unknown>[], subset: number[]): Record<string, unknown> {
  const [first, ...rest] = subset;
  const body = withoutSorting(bodies[first]);
  const extra = rest.map(i => ({ processInstanceBusinessKeyLike: bodies[i]['processInstanceBusinessKeyLike'] }));
  return extra.length === 0 ? body : { ...body, orQueries: [...((body['orQueries'] as unknown[]) ?? []), ...extra] };
}

export function withoutSorting(body: Record<string, unknown>): Record<string, unknown> {
  const { sorting, ...rest } = body;
  return rest;
}
