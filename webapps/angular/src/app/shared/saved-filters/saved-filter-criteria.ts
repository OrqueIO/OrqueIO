import type { GlobalSearchField, MultiValueFilter } from '../../services/cockpit.service';

/**
 * Screens that offer "Save current filter". A saved filter is stored once, in a common format,
 * and converted to the criteria of the screen that applies it.
 */
export type SavedFilterScreen = 'search' | 'migration';

export type CommonCriterion = MultiValueFilter;

export const STATE_VALUES = ['active', 'suspended', 'completed', 'terminated'] as const;
type StateValue = typeof STATE_VALUES[number];

const SUPPORTED_FIELDS: Record<SavedFilterScreen, ReadonlySet<string>> = {
  search: new Set<GlobalSearchField>([
    'businessKey', 'instanceId', 'state', 'processDefinition', 'withIncidents',
    'startedAfter', 'startedBefore', 'finishedAfter', 'finishedBefore', 'variable', 'variables'
  ]),
  migration: new Set<GlobalSearchField>([
    'businessKey', 'instanceId', 'state', 'withIncidents',
    'superProcessInstanceId', 'subProcessInstanceId',
    'incidentId', 'incidentType', 'incidentMessage', 'activityId', 'variable', 'variables'
  ])
};

export function isCriterionAvailableOnScreen(field: string, screen: SavedFilterScreen): boolean {
  return SUPPORTED_FIELDS[screen].has(field);
}

const SUPPORTED_STATES: Record<SavedFilterScreen, ReadonlySet<StateValue>> = {
  search: new Set<StateValue>(STATE_VALUES),
  migration: new Set<StateValue>(['active', 'suspended'])
};

export const CRITERION_LABEL_KEYS: Readonly<Record<string, string>> = {
  businessKey: 'cockpit.processes.filters.businessKey',
  instanceId: 'cockpit.processes.filters.instanceId',
  state: 'cockpit.processes.filters.state',
  processDefinition: 'cockpit.processes.filters.processDefinition',
  withIncidents: 'cockpit.processes.filters.withIncidents',
  withJobsRetrying: 'cockpit.processes.filters.withJobsRetrying',
  superProcessInstanceId: 'cockpit.processes.filters.superProcessInstanceId',
  subProcessInstanceId: 'cockpit.processes.filters.subProcessInstanceId',
  incidentId: 'cockpit.processes.filters.incidentId',
  incidentType: 'cockpit.processes.filters.incidentType',
  incidentMessage: 'cockpit.processes.filters.incidentMessage',
  activityId: 'cockpit.processes.filters.activityId',
  startedAfter: 'cockpit.processes.filters.startedAfter',
  startedBefore: 'cockpit.processes.filters.startedBefore',
  finishedAfter: 'cockpit.processes.filters.finishedAfter',
  finishedBefore: 'cockpit.processes.filters.finishedBefore',
  variable: 'cockpit.processes.filters.variable',
  variables: 'cockpit.processes.filters.variable'
};

export const STATE_LABEL_KEYS: Readonly<Record<StateValue, string>> = {
  active: 'cockpit.processes.filters.stateActive',
  suspended: 'cockpit.processes.filters.stateSuspended',
  completed: 'cockpit.processes.filters.stateCompleted',
  terminated: 'cockpit.processes.filters.stateTerminated'
};

export interface UnsupportedCriterion {
  field: string;
  values?: string[];
}

export interface ScreenCriteria {
  criteria: MultiValueFilter[];
  unsupported: UnsupportedCriterion[];
}

function copy(criterion: MultiValueFilter): MultiValueFilter {
  return JSON.parse(JSON.stringify(criterion)) as MultiValueFilter;
}

function isStateValue(value: string): value is StateValue {
  return (STATE_VALUES as readonly string[]).includes(value);
}


export function toCommonCriteria(criteria: readonly MultiValueFilter[]): CommonCriterion[] {
  const result: CommonCriterion[] = [];
  const states: StateValue[] = [];
  let stateIndex = -1;

  const addStates = (values: string[]) => {
    if (stateIndex < 0) {
      stateIndex = result.length;
      result.push({ field: 'state', values: [] });
    }
    for (const raw of values) {
      const value = raw.toLowerCase();
      if (isStateValue(value) && !states.includes(value)) {
        states.push(value);
      }
    }
  };

  for (const criterion of criteria) {
    const field = criterion.field as string;
    if (field === 'state') {
      addStates(criterion.values ?? []);
    } else if (field === 'stateActive') {
      addStates(['active']);
    } else if (field === 'stateSuspended') {
      addStates(['suspended']);
    } else if (field === 'stateCompleted') {
      addStates(['completed']);
    } else if (field === 'stateTerminated') {
      addStates(['terminated']);
    } else {
      result.push(copy(criterion));
    }
  }

  if (stateIndex >= 0) {
    const ordered = STATE_VALUES.filter(v => states.includes(v));
    if (ordered.length === 0) {
      result.splice(stateIndex, 1);
    } else {
      result[stateIndex] = { field: 'state', values: [...ordered] };
    }
  }
  return result;
}


export function toScreenCriteria(criteria: readonly CommonCriterion[], screen: SavedFilterScreen): ScreenCriteria {
  const result: MultiValueFilter[] = [];
  const unsupported: UnsupportedCriterion[] = [];

  for (const criterion of toCommonCriteria(criteria)) {
    const field = criterion.field as string;
    if (!SUPPORTED_FIELDS[screen].has(field)) {
      unsupported.push({ field });
      continue;
    }
    if (field === 'businessKey' && screen === 'migration' && criterion.values.length > 1) {
      unsupported.push({ field, values: criterion.values.slice(1) });
      continue;
    }
    if (field !== 'state') {
      result.push(copy(criterion));
      continue;
    }

    const values = criterion.values as StateValue[];
    const notApplicable = values.filter(v => !SUPPORTED_STATES[screen].has(v));
    if (notApplicable.length > 0) {
      unsupported.push({ field, values: notApplicable });
      continue;
    }
    if (screen === 'migration') {
      if (values.includes('active')) result.push({ field: 'stateActive', values: [] });
      if (values.includes('suspended')) result.push({ field: 'stateSuspended', values: [] });
    } else {
      result.push({ field: 'state', values: [...values] });
    }
  }

  return { criteria: result, unsupported };
}
