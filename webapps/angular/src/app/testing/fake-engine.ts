import { HttpErrorResponse, HttpInterceptorFn, HttpResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';

/**
 * In-memory process engine for specs. It evaluates the historic and runtime process instance
 * queries and the batch endpoints with the rules measured on the dev engine:
 * - the conditions of an orQueries group are ORed, the groups are ANDed with the main query;
 * - two state flags in the main query are refused (400 "Already querying ... with another state");
 * - variables are typed (the string "20" does not match the Integer 20); a Date variable is compared
 *   as an instant with an ISO date string; dates of the criteria are compared as instants;
 * - LIKE uses "\" as escape character;
 * - activityIdIn: running executions; incidentIdIn: incidents of the instance;
 * - unknown body fields are ignored (as the engine ignores them);
 * - /process-instance/delete ignores historicProcessInstanceQuery (only
 *   /process-instance/delete-historic-query-based reads it);
 * - a batch endpoint refuses an empty selection (400 with the engine's message).
 */

export type FakeState = 'ACTIVE' | 'SUSPENDED' | 'COMPLETED' | 'EXTERNALLY_TERMINATED' | 'INTERNALLY_TERMINATED';

export type FakeVariable = string | number | boolean | { type: 'Date'; value: string };

export interface FakeInstance {
  id: string;
  businessKey: string;
  definitionKey: string;
  definitionId: string;
  state: FakeState;
  startTime: string;
  endTime: string | null;
  superProcessInstanceId: string | null;
  subProcessInstanceIds: string[];
  incidents: Array<{ id: string; type: string; message: string }>;
  jobsRetrying: boolean;
  variables: Record<string, FakeVariable>;
  /** Activities the instance currently waits in (runtime ACT_RU_EXECUTION). */
  activities: string[];
}

export interface RecordedRequest {
  method: string;
  path: string;
  params: Record<string, string>;
  body: any;
}

const UNFINISHED: FakeState[] = ['ACTIVE', 'SUSPENDED'];
const STATE_FLAGS: Record<string, FakeState> = {
  active: 'ACTIVE', suspended: 'SUSPENDED', completed: 'COMPLETED',
  externallyTerminated: 'EXTERNALLY_TERMINATED', internallyTerminated: 'INTERNALLY_TERMINATED'
};

export class FakeEngineError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

/** SQL LIKE with "\" as escape character. */
export function sqlLike(value: string, pattern: string, ignoreCase = false): boolean {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\' && i + 1 < pattern.length) { re += escapeRe(pattern[++i]); continue; }
    re += c === '%' ? '.*' : c === '_' ? '.' : escapeRe(c);
  }
  return new RegExp(`^${re}$`, ignoreCase ? 'is' : 's').test(value);
}

function escapeRe(c: string): string {
  return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Instant of an engine date ("2026-01-15T10:00:00.000+0100"), or NaN. */
export function instant(value: string): number {
  return Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?([+-]\d{4}|Z)?$/;

function compare(actual: FakeVariable | undefined, operator: string, expected: unknown, ignoreCase: boolean): boolean {
  if (actual === undefined) return false;
  let a: unknown = actual;
  let e: unknown = expected;
  if (typeof actual === 'object') {
    // Date variable: compared as an instant with an ISO date string; any other value never matches
    if (typeof expected !== 'string' || !ISO_DATE.test(expected)) return operator === 'neq';
    a = instant(actual.value);
    e = instant(expected);
  } else if (operator === 'like') {
    return typeof actual === 'string' && typeof expected === 'string' && sqlLike(actual, expected, ignoreCase);
  } else if (typeof actual !== typeof expected) {
    return operator === 'neq';
  } else if (ignoreCase && typeof actual === 'string') {
    a = actual.toLowerCase();
    e = String(expected).toLowerCase();
  }
  switch (operator) {
    case 'eq': return a === e;
    case 'neq': return a !== e;
    case 'gt': return (a as any) > (e as any);
    case 'gteq': return (a as any) >= (e as any);
    case 'lt': return (a as any) < (e as any);
    case 'lteq': return (a as any) <= (e as any);
    default: return false;
  }
}

function variableMatches(instance: FakeInstance, c: any, namesIgnoreCase: boolean, valuesIgnoreCase: boolean): boolean {
  const name = Object.keys(instance.variables).find(n => namesIgnoreCase ? n.toLowerCase() === String(c.name).toLowerCase() : n === c.name);
  return compare(name === undefined ? undefined : instance.variables[name], c.operator ?? 'eq', c.value, valuesIgnoreCase);
}

/** The conditions of one query object, each one a predicate on an instance. */
function conditions(q: Record<string, any>): Array<(i: FakeInstance) => boolean> {
  const list: Array<(i: FakeInstance) => boolean> = [];
  const ids = q['processInstanceIds'] ? new Set<string>(q['processInstanceIds']) : null;
  if (ids) list.push(i => ids.has(i.id));
  if (q['processInstanceId']) list.push(i => i.id === q['processInstanceId']);
  if (q['processInstanceBusinessKey']) list.push(i => i.businessKey === q['processInstanceBusinessKey']);
  if (q['processInstanceBusinessKeyIn']) list.push(i => q['processInstanceBusinessKeyIn'].includes(i.businessKey));
  if (q['processInstanceBusinessKeyLike']) list.push(i => sqlLike(i.businessKey, q['processInstanceBusinessKeyLike']));
  if (q['processDefinitionKey']) list.push(i => i.definitionKey === q['processDefinitionKey']);
  if (q['processDefinitionKeyIn']) list.push(i => q['processDefinitionKeyIn'].includes(i.definitionKey));
  if (q['processDefinitionId']) list.push(i => i.definitionId === q['processDefinitionId']);
  if (q['processDefinitionIdIn']) list.push(i => q['processDefinitionIdIn'].includes(i.definitionId));
  const states = Object.keys(STATE_FLAGS).filter(f => q[f]).map(f => STATE_FLAGS[f]);
  if (states.length > 0) list.push(i => states.includes(i.state));
  if (q['unfinished']) list.push(i => UNFINISHED.includes(i.state));
  if (q['finished']) list.push(i => !UNFINISHED.includes(i.state));
  if (q['startedAfter']) list.push(i => instant(i.startTime) >= instant(q['startedAfter']));
  if (q['startedBefore']) list.push(i => instant(i.startTime) <= instant(q['startedBefore']));
  if (q['finishedAfter']) list.push(i => !!i.endTime && instant(i.endTime) >= instant(q['finishedAfter']));
  if (q['finishedBefore']) list.push(i => !!i.endTime && instant(i.endTime) <= instant(q['finishedBefore']));
  if (q['superProcessInstanceId']) list.push(i => i.superProcessInstanceId === q['superProcessInstanceId']);
  if (q['subProcessInstanceId']) list.push(i => i.subProcessInstanceIds.includes(q['subProcessInstanceId']));
  if (q['withIncidents']) list.push(i => i.incidents.length > 0);
  if (q['incidentIdIn']) list.push(i => i.incidents.some(x => q['incidentIdIn'].includes(x.id)));
  if (q['incidentType']) list.push(i => i.incidents.some(x => x.type === q['incidentType']));
  if (q['incidentMessageLike']) list.push(i => i.incidents.some(x => sqlLike(x.message, q['incidentMessageLike'])));
  if (q['withJobsRetrying']) list.push(i => i.jobsRetrying);
  if (q['activityIdIn']) list.push(i => i.activities.some(a => q['activityIdIn'].includes(a)));
  for (const v of q['variables'] ?? []) {
    list.push(i => variableMatches(i, v, !!q['variableNamesIgnoreCase'], !!q['variableValuesIgnoreCase']));
  }
  return list;
}

/** Instances selected by a historic process instance query (POST /history/process-instance body). */
export function evaluateHistoricQuery(instances: FakeInstance[], q: Record<string, any>): FakeInstance[] {
  if (Object.keys(STATE_FLAGS).filter(f => q[f]).length > 1) {
    throw new FakeEngineError(400, 'Already querying for historic process instance with another state');
  }
  const main = conditions(q);
  const groups: Array<Array<(i: FakeInstance) => boolean>> = (q['orQueries'] ?? []).map((g: Record<string, any>) => conditions(g));
  return instances.filter(i => main.every(c => c(i)) && groups.every(g => g.length === 0 || g.some(c => c(i))));
}

/** Instances selected by a runtime process instance query (POST /process-instance body or GET params). */
export function evaluateRuntimeQuery(instances: FakeInstance[], q: Record<string, any>): FakeInstance[] {
  const list = (v: unknown) => Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : undefined;
  const idList = list(q['processInstanceIds']);
  const ids = idList ? new Set<string>(idList) : null;
  return instances.filter(i => {
    if (!UNFINISHED.includes(i.state)) return false;
    const activityIdIn = list(q['activityIdIn']);
    if (activityIdIn && !i.activities.some(a => activityIdIn.includes(a))) return false;
    const keyIn = list(q['processDefinitionKeyIn']);
    if (keyIn && !keyIn.includes(i.definitionKey)) return false;
    if (q['processDefinitionKey'] && q['processDefinitionKey'] !== i.definitionKey) return false;
    if (q['processDefinitionId'] && q['processDefinitionId'] !== i.definitionId) return false;
    if (ids && !ids.has(i.id)) return false;
    return true;
  });
}

/**
 * Execution endpoints: what each one reads to select its instances, and its answer to an empty
 * selection (messages of the dev engine).
 */
export const EXECUTION_ENDPOINTS: Record<string, { reads: Array<'ids' | 'historic' | 'runtime'>; idsField: string; empty: string }> = {
  '/process-instance/suspended-async': { reads: ['ids', 'historic', 'runtime'], idsField: 'processInstanceIds', empty: 'No process instance ids given: process Instance Ids is empty' },
  '/process-instance/delete': { reads: ['ids', 'runtime'], idsField: 'processInstanceIds', empty: 'processInstanceIds is empty' },
  '/process-instance/delete-historic-query-based': { reads: ['ids', 'historic'], idsField: 'processInstanceIds', empty: 'processInstanceIds is empty' },
  '/process-instance/job-retries-historic-query-based': { reads: ['ids', 'historic'], idsField: 'processInstances', empty: 'jobIds is empty' },
  '/external-task/retries-async': { reads: ['ids', 'historic', 'runtime'], idsField: 'processInstanceIds', empty: 'externalTaskIds is empty' },
  '/process-instance/variables-async': { reads: ['ids', 'historic', 'runtime'], idsField: 'processInstanceIds', empty: 'processInstanceIds is empty' },
  '/process-instance/message-async': { reads: ['ids', 'historic', 'runtime'], idsField: 'processInstanceIds', empty: 'Process instance ids cannot be empty: process instance ids is empty' },
  '/history/process-instance/delete': { reads: ['ids', 'historic'], idsField: 'historicProcessInstanceIds', empty: 'historicProcessInstanceIds is empty' },
  '/history/process-instance/set-removal-time': { reads: ['ids', 'historic'], idsField: 'historicProcessInstanceIds', empty: 'historicProcessInstances is empty' }
};

/** Instances a batch request on this endpoint acts on (what the endpoint reads of the body). */
export function selectedByExecution(instances: FakeInstance[], body: any, path: string): FakeInstance[] {
  const rule = EXECUTION_ENDPOINTS[path];
  if (!rule) throw new Error(`unknown execution endpoint ${path}`);
  const selected = new Map<string, FakeInstance>();
  const ids: string[] | undefined = body[rule.idsField];
  if (ids) {
    const set = new Set(ids);
    instances.filter(i => set.has(i.id)).forEach(i => selected.set(i.id, i));
  }
  if (rule.reads.includes('historic') && body.historicProcessInstanceQuery) {
    evaluateHistoricQuery(instances, body.historicProcessInstanceQuery).forEach(i => selected.set(i.id, i));
  }
  if (rule.reads.includes('runtime') && body.processInstanceQuery) {
    evaluateRuntimeQuery(instances, body.processInstanceQuery).forEach(i => selected.set(i.id, i));
  }
  return [...selected.values()];
}

export interface FakeEngine {
  instances: FakeInstance[];
  requests: RecordedRequest[];
  /** Batches created (requests that would change data and were accepted). */
  executions: RecordedRequest[];
  /** Fails the next requests whose path matches. */
  failPaths: RegExp[];
  /** Same limit as the engine (queryMaxResultsLimit). */
  maxResultsLimit: number;
  interceptor: HttpInterceptorFn;
}

export function createFakeEngine(instances: FakeInstance[]): FakeEngine {
  const engine: FakeEngine = {
    instances,
    requests: [],
    executions: [],
    failPaths: [],
    maxResultsLimit: 2000,
    interceptor: (req, next) => {
      const path = req.url.replace(/^.*\/engine\/default/, '').replace(/^.*\/engine-rest/, '');
      const params: Record<string, string> = {};
      req.params.keys().forEach(k => params[k] = req.params.get(k)!);
      const recorded: RecordedRequest = { method: req.method, path, params, body: req.body };
      engine.requests.push(recorded);
      const error = (status: number, message: string) =>
        throwError(() => new HttpErrorResponse({ status, url: req.url, error: { type: 'InvalidRequestException', message } }));
      if (engine.failPaths.some(p => p.test(path))) return error(500, 'failure');
      const ok = (body: unknown) => of(new HttpResponse({ status: 200, body }));
      const page = <T>(items: T[]) => {
        const first = Number(params['firstResult'] ?? 0);
        const max = params['maxResults'] !== undefined ? Number(params['maxResults']) : Infinity;
        return items.slice(first, first + max);
      };
      try {
        if (req.method !== 'GET' && EXECUTION_ENDPOINTS[path]) {
          if (selectedByExecution(engine.instances, req.body, path).length === 0) return error(400, EXECUTION_ENDPOINTS[path].empty);
          engine.executions.push(recorded);
          return ok({ id: `batch-${engine.executions.length}`, type: 'fake' });
        }
        if (path === '/history/process-instance/count') {
          return ok({ count: evaluateHistoricQuery(engine.instances, req.body as any).length });
        }
        if (path === '/history/process-instance' && req.method === 'POST') {
          if (Number(params['maxResults']) > engine.maxResultsLimit) return error(400, 'An unbound number of results is forbidden!');
          const found = evaluateHistoricQuery(engine.instances, req.body as any)
            .sort((a, b) => instant(b.startTime) - instant(a.startTime) || a.id.localeCompare(b.id));
          return ok(page(found).map(toHistoric));
        }
        if (path === '/process-instance/count') {
          return ok({ count: evaluateRuntimeQuery(engine.instances, (req.body ?? params) as any).length });
        }
        if (path === '/process-instance') {
          if (params['maxResults'] === undefined || Number(params['maxResults']) > engine.maxResultsLimit) return error(400, 'An unbound number of results is forbidden!');
          const found = evaluateRuntimeQuery(engine.instances, (req.method === 'GET' ? params : req.body) as any)
            .sort((a, b) => a.id.localeCompare(b.id));
          return ok(page(found).map(i => ({ id: i.id, definitionId: i.definitionId, businessKey: i.businessKey, suspended: i.state === 'SUSPENDED' })));
        }
      } catch (e) {
        if (e instanceof FakeEngineError) return error(e.status, e.message);
        throw e;
      }
      return ok([]);
    }
  };
  return engine;
}

function toHistoric(i: FakeInstance) {
  return {
    id: i.id, businessKey: i.businessKey, processDefinitionKey: i.definitionKey, processDefinitionId: i.definitionId,
    processDefinitionName: i.definitionKey, state: i.state, startTime: i.startTime, endTime: i.endTime,
    superProcessInstanceId: i.superProcessInstanceId
  };
}
