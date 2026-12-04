import { parseVariableValue, type MultiValueFilter } from '../../../../services/cockpit.service';

export interface VariableQueryParam {
  name: string;
  operator: string;
  value: unknown;
}


export interface ProcessInstanceQueryDto {
  [key: string]: unknown;
  processDefinitionId: string;
  processInstanceIds?: string[];
  businessKeyLike?: string;
  incidentMessageLike?: string;
  incidentId?: string;
  incidentType?: string;
  withIncident?: boolean;
  active?: boolean;
  suspended?: boolean;
  activityIdIn?: string[];
  superProcessInstance?: string;
  subProcessInstance?: string;
  variables?: VariableQueryParam[];
  variableNamesIgnoreCase?: boolean;
  variableValuesIgnoreCase?: boolean;
  orQueries?: OrQueryDto[];
}

export interface OrQueryDto {
  variables: VariableQueryParam[];
  variableNamesIgnoreCase?: boolean;
  variableValuesIgnoreCase?: boolean;
}

export interface RuntimeQueryOptions {
  variableNamesIgnoreCase?: boolean;
  variableValuesIgnoreCase?: boolean;
}


export const RUNTIME_QUERY_PARAMETERS: Readonly<Record<string, string>> = {
  instanceId: 'processInstanceIds',
  businessKey: 'businessKeyLike',
  stateActive: 'active',
  stateSuspended: 'suspended',
  state: 'active / suspended',
  withIncidents: 'withIncident',
  incidentId: 'incidentId',
  incidentType: 'incidentType',
  incidentMessage: 'incidentMessageLike',
  activityId: 'activityIdIn',
  superProcessInstanceId: 'superProcessInstance',
  subProcessInstanceId: 'subProcessInstance',
  superProcessInstance: 'superProcessInstance',
  subProcessInstance: 'subProcessInstance',
  variables: 'variables',
  variable: 'variables'
};

function containsPattern(value: string): string {
  return `%${value.replace(/[%_]/g, '\\$&')}%`;
}


export function buildRuntimeProcessInstanceQuery(
  criteria: readonly MultiValueFilter[],
  sourceDefinitionId: string,
  options: RuntimeQueryOptions = {}
): ProcessInstanceQueryDto {
  const query: ProcessInstanceQueryDto = {
    processDefinitionId: sourceDefinitionId
  };

  let hasActiveState = false;
  let hasSuspendedState = false;
  const variableGroups = new Map<string, { name: string; operator: string; values: string[] }>();

  const addVariable = (name: string | undefined, operator: string | undefined, values: readonly string[] | undefined) => {
    const trimmed = (name ?? '').trim();
    if (!trimmed || !values || values.length === 0) {
      return;
    }
    const op = operator || 'eq';
    const key = `${trimmed}::${op}`;
    const group = variableGroups.get(key) ?? { name: trimmed, operator: op, values: [] };
    for (const value of values) {
      if (!group.values.includes(value)) {
        group.values.push(value);
      }
    }
    variableGroups.set(key, group);
  };

  for (const criterion of criteria) {
    const values = criterion.values ?? [];
    const first = values.find(v => v !== undefined && v !== null && String(v).trim() !== '');

    switch (criterion.field as string) {
      case 'instanceId':
        if (values.length > 0) {
          query.processInstanceIds = [...values];
        }
        break;

      case 'businessKey':
        if (first !== undefined) {
          query.businessKeyLike = containsPattern(first);
        }
        break;

      case 'state':
        hasActiveState = hasActiveState || values.some(v => v.toLowerCase() === 'active');
        hasSuspendedState = hasSuspendedState || values.some(v => v.toLowerCase() === 'suspended');
        break;

      case 'stateActive':
        hasActiveState = true;
        break;

      case 'stateSuspended':
        hasSuspendedState = true;
        break;

      case 'withIncidents':
        query.withIncident = true;
        break;

      case 'incidentId':
        if (first !== undefined) query.incidentId = first;
        break;

      case 'incidentType':
        if (first !== undefined) query.incidentType = first;
        break;

      case 'incidentMessage':
        if (first !== undefined) query.incidentMessageLike = containsPattern(first);
        break;

      case 'activityId':
        if (values.length > 0) query.activityIdIn = [...values];
        break;

      case 'superProcessInstanceId':
      case 'superProcessInstance':
        if (first !== undefined) query.superProcessInstance = first;
        break;

      case 'subProcessInstanceId':
      case 'subProcessInstance':
        if (first !== undefined) query.subProcessInstance = first;
        break;

      case 'variables':
      case 'variable':
        for (const line of criterion.variableLines ?? []) {
          addVariable(line.variableName, line.variableOperator, line.values);
        }
        if (criterion.variableName) {
          addVariable(criterion.variableName, criterion.variableOperator, values);
        }
        break;
    }
  }

  if (hasActiveState && !hasSuspendedState) {
    query.active = true;
  } else if (hasSuspendedState && !hasActiveState) {
    query.suspended = true;
  }

  const namesIgnoreCase = options.variableNamesIgnoreCase === true;
  const valuesIgnoreCase = options.variableValuesIgnoreCase === true;
  const toParam = (name: string, operator: string, raw: string): VariableQueryParam =>
    ({ name, operator, value: parseVariableValue(raw, operator) });

  const single: VariableQueryParam[] = [];
  const orQueries: OrQueryDto[] = [];
  let singleLike = false;
  for (const group of variableGroups.values()) {
    if (group.values.length === 1) {
      single.push(toParam(group.name, group.operator, group.values[0]));
      singleLike = singleLike || group.operator === 'like';
    } else {
      orQueries.push({
        variables: group.values.map(v => toParam(group.name, group.operator, v)),
        ...(namesIgnoreCase ? { variableNamesIgnoreCase: true } : {}),
        ...(valuesIgnoreCase || group.operator === 'like' ? { variableValuesIgnoreCase: true } : {})
      });
    }
  }

  if (single.length > 0) {
    query.variables = single;
  }
  if (orQueries.length > 0) {
    query.orQueries = orQueries;
  }
  if (variableGroups.size > 0) {
    if (namesIgnoreCase) query.variableNamesIgnoreCase = true;
    if (valuesIgnoreCase || singleLike) query.variableValuesIgnoreCase = true;
  }

  return query;
}


export function firstBusinessKeyOnly(criteria: readonly MultiValueFilter[]): {
  criteria: MultiValueFilter[];
  dropped: string[];
} {
  const dropped: string[] = [];
  const result = criteria.map(criterion => {
    if (criterion.field !== 'businessKey' || criterion.values.length <= 1) {
      return criterion;
    }
    dropped.push(...criterion.values.slice(1));
    return { ...criterion, values: [criterion.values[0]] };
  });
  return { criteria: result, dropped };
}
