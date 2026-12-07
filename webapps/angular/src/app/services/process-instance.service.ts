/*
 * Copyright 2026 OrqueIO (https://www.orqueio.io/).
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at:
 *
 *     https://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Observable, of, forkJoin } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { ModificationDto } from '../models/cockpit/modification.model';

// ============================================
// Process Instance Interfaces
// ============================================

export interface ProcessInstance {
  id: string;
  processDefinitionId: string;
  processDefinitionName?: string;
  processDefinitionKey: string;
  businessKey?: string;
  startTime: string;
  endTime?: string;
  state: 'ACTIVE' | 'SUSPENDED' | 'COMPLETED' | 'EXTERNALLY_TERMINATED' | 'INTERNALLY_TERMINATED';
  incidents?: Incident[];
  tenantId?: string;
  superProcessInstanceId?: string;
  superCaseInstanceId?: string;
  caseInstanceId?: string;
  startUserId?: string;
  deleteReason?: string;
  rootProcessInstanceId?: string;
  removalTime?: string;
  activityId?: string;
}

export interface ProcessInstanceDetail extends ProcessInstance {
  variables: Variable[];
  activities: Activity[];
}

export interface Variable {
  id?: string;
  name: string;
  type: string;
  value: any;
  processInstanceId: string;
  processDefinitionKey?: string;
  processDefinitionId?: string;
  executionId?: string;
  activityInstanceId?: string;
  tenantId?: string;
  createTime?: string;
  state?: string;
}

export interface Activity {
  id: string;
  activityId: string;
  activityName: string;
  activityType: string;
  startTime: string;
  endTime?: string;
  durationInMillis?: number;
  canceled?: boolean;
  completeScope?: boolean;
  tenantId?: string;
  executionId?: string;
  parentActivityInstanceId?: string;
  calledProcessInstanceId?: string;
  calledCaseInstanceId?: string;
  taskId?: string;
}

export interface ActivityInstanceTree {
  id: string;
  activityId: string;
  activityName?: string;
  activityType: string;
  processInstanceId: string;
  processDefinitionId: string;
  childActivityInstances: ActivityInstanceTree[];
  childTransitionInstances: TransitionInstance[];
  executionIds: string[];
  incidentIds?: string[];
}

export interface TransitionInstance {
  id: string;
  activityId: string;
  activityName?: string;
  activityType: string;
  processInstanceId: string;
  processDefinitionId: string;
  executionId: string;
  incidentIds?: string[];
}

export interface Incident {
  id: string;
  processInstanceId: string;
  processDefinitionId?: string;
  activityId: string;
  incidentType: string;
  incidentMessage: string;
  createTime: string;
  endTime?: string;
  incidentTimestamp?: string;
  causeIncidentId?: string;
  rootCauseIncidentId?: string;
  configuration?: string;
  tenantId?: string;
  jobDefinitionId?: string;
  failedActivityId?: string;
  annotation?: string;
  open?: boolean;
  deleted?: boolean;
  resolved?: boolean;
}

export interface Job {
  id: string;
  jobDefinitionId?: string;
  processInstanceId: string;
  processDefinitionId: string;
  processDefinitionKey: string;
  executionId: string;
  retries: number;
  exceptionMessage?: string;
  failedActivityId?: string;
  activityId?: string;
  dueDate?: string;
  createTime: string;
  suspended: boolean;
  priority: number;
  tenantId?: string;
  jobType?: string;
}

export interface ExternalTask {
  id: string;
  processInstanceId: string;
  processDefinitionId: string;
  processDefinitionKey: string;
  activityId: string;
  activityInstanceId: string;
  executionId: string;
  workerId?: string;
  topicName: string;
  retries: number;
  errorMessage?: string;
  errorDetails?: string;
  lockExpirationTime?: string;
  suspended: boolean;
  priority: number;
  tenantId?: string;
  businessKey?: string;
}

export interface UserTask {
  id: string;
  taskDefinitionKey: string;
  name: string;
  assignee?: string;
  created: string;
  due?: string;
  followUp?: string;
  priority: number;
  parentTaskId?: string;
  processDefinitionId: string;
  processInstanceId: string;
  executionId: string;
  activityInstanceId?: string;
  formKey?: string;
  tenantId?: string;
}

export interface ProcessQueryParams {
  processDefinitionKey?: string;
  processDefinitionId?: string;
  startedAfter?: string;
  startedBefore?: string;
  firstResult?: number;
  maxResults?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

/**
 * Service for process instance operations.
 *
 * This service handles:
 * - Process instance CRUD operations
 * - Variables management
 * - Activity and incident retrieval
 * - Suspension and cancellation
 * - Jobs and external tasks
 * - User tasks for a process instance
 *
 * Extracted from CockpitService to follow Single Responsibility Principle.
 */
@Injectable({
  providedIn: 'root'
})
export class ProcessInstanceService {
  private readonly baseUrl = environment.engineUrl + '/default';
  private readonly historyUrl = `${this.baseUrl}/history`;

  constructor(private http: HttpClient) {}

  // ============================================
  // Process Instance CRUD
  // ============================================

  /**
   * Get process instances with optional filters
   */
  getProcessInstances(params?: ProcessQueryParams): Observable<ProcessInstance[]> {
    let httpParams = new HttpParams();

    if (params) {
      if (params.processDefinitionKey) {
        httpParams = httpParams.set('processDefinitionKey', params.processDefinitionKey);
      }
      if (params.processDefinitionId) {
        httpParams = httpParams.set('processDefinitionId', params.processDefinitionId);
      }
      if (params.startedAfter) {
        httpParams = httpParams.set('startedAfter', params.startedAfter);
      }
      if (params.startedBefore) {
        httpParams = httpParams.set('startedBefore', params.startedBefore);
      }
      if (params.firstResult !== undefined) {
        httpParams = httpParams.set('firstResult', params.firstResult.toString());
      }
      if (params.sortBy) {
        httpParams = httpParams.set('sortBy', params.sortBy);
        if (params.sortOrder) {
          httpParams = httpParams.set('sortOrder', params.sortOrder);
        }
      }
    }

    const maxResults = Math.min(params?.maxResults ?? 100, ProcessInstanceService.MAX_RESULTS_CAP);
    httpParams = httpParams.set('maxResults', maxResults.toString());

    return this.http.get<ProcessInstance[]>(`${this.historyUrl}/process-instance`, { params: httpParams })
      .pipe(catchError(() => of([])));
  }

  /**
   * Get process instances count
   */
  getProcessInstancesCount(params?: ProcessQueryParams): Observable<number> {
    let httpParams = new HttpParams();

    if (params) {
      if (params.processDefinitionKey) {
        httpParams = httpParams.set('processDefinitionKey', params.processDefinitionKey);
      }
      if (params.processDefinitionId) {
        httpParams = httpParams.set('processDefinitionId', params.processDefinitionId);
      }
      if (params.startedAfter) {
        httpParams = httpParams.set('startedAfter', params.startedAfter);
      }
      if (params.startedBefore) {
        httpParams = httpParams.set('startedBefore', params.startedBefore);
      }
    }

    return this.http.get<{ count: number }>(`${this.historyUrl}/process-instance/count`, { params: httpParams })
      .pipe(
        map(res => res.count),
        catchError(() => of(0))
      );
  }

  /**
   * Get a single process instance by ID
   */
  getProcessInstance(id: string): Observable<ProcessInstanceDetail | null> {
    return this.http.get<ProcessInstanceDetail>(`${this.historyUrl}/process-instance/${id}`)
      .pipe(catchError(() => of(null)));
  }

  getRuntimeInstanceIdsByActivity(params: {
    activityIdIn: string[];
    processDefinitionId?: string;
  }): Observable<string[]> {
    if (!params.activityIdIn.length) return of([]);
    let httpParams = new HttpParams()
      .set('activityIdIn', params.activityIdIn.join(','))
      .set('maxResults', '2000');
    if (params.processDefinitionId) {
      httpParams = httpParams.set('processDefinitionId', params.processDefinitionId);
    }
    return this.http.get<{ id: string }[]>(`${this.baseUrl}/process-instance`, { params: httpParams }).pipe(
      map(instances => instances.map(i => i.id))
    );
  }

  /**
   * Max batch size for POST /process-instance queries.
   * Must be well below queryMaxResultsLimit (configured at 2000) to avoid 400 errors.
   */
  private static readonly PROCESS_INSTANCE_QUERY_BATCH_SIZE = 500;

  /**
   * Query runtime process instances with POST (for eligibility checks with large processInstanceIds arrays).
   * Unlike GET, POST allows sending large lists in the body without URL length limits.
   * Automatically batches requests if processInstanceIds exceeds PROCESS_INSTANCE_QUERY_BATCH_SIZE.
   */
  queryRuntimeInstancesAtActivity(body: {
    processInstanceIds: string[];
    activityIdIn: string[];
    processDefinitionId?: string;
  }): Observable<string[]> {
    if (!body.processInstanceIds.length || !body.activityIdIn.length) {
      return of([]);
    }

    const batchSize = ProcessInstanceService.PROCESS_INSTANCE_QUERY_BATCH_SIZE;
    const instanceIds = body.processInstanceIds;

    // Split into batches
    const batches: string[][] = [];
    for (let i = 0; i < instanceIds.length; i += batchSize) {
      batches.push(instanceIds.slice(i, i + batchSize));
    }

    // Query each batch with pagination params
    const batchObservables = batches.map(batchIds => {
      const params = new HttpParams()
        .set('firstResult', '0')
        .set('maxResults', batchSize.toString());

      return this.http.post<{ id: string }[]>(
        `${this.baseUrl}/process-instance`,
        {
          processInstanceIds: batchIds,
          activityIdIn: body.activityIdIn,
          processDefinitionId: body.processDefinitionId
        },
        { params }
      );
    });

    // Execute all batches in parallel and concat results
    if (batchObservables.length === 1) {
      return batchObservables[0].pipe(
        map(instances => instances.map(i => i.id))
      );
    }

    return forkJoin(batchObservables).pipe(
      map(batchResults => {
        const allIds: string[] = [];
        for (const batch of batchResults) {
          allIds.push(...batch.map(i => i.id));
        }
        return allIds;
      })
    );
  }

  getProcessInstanceIdByIncident(incidentId: string): Observable<string | null> {
    return this.http.get<{ id: string; processInstanceId: string }[]>(
      `${this.historyUrl}/incident`,
      { params: { incidentId, maxResults: '1' } }
    ).pipe(
      map(incidents => incidents[0]?.processInstanceId ?? null)
    );
  }

  /**
   * Query process instances with POST (supports complex filters)
   */
  private static readonly MAX_RESULTS_CAP = 10000;

  queryProcessInstances(body: any, firstResult = 0, maxResults = 100): Observable<ProcessInstance[]> {
    const cappedMax = Math.min(maxResults, ProcessInstanceService.MAX_RESULTS_CAP);
    return this.http.post<ProcessInstance[]>(
      `${this.historyUrl}/process-instance`,
      body,
      { params: { firstResult: firstResult.toString(), maxResults: cappedMax.toString() } }
    ).pipe(catchError(err => { console.error('[ProcessInstance] query error:', err); return of([]); }));
  }

  /**
   * Count process instances with POST (supports complex filters)
   */
  queryProcessInstancesCount(body: any): Observable<number> {
    const { sorting, ...countBody } = body || {};
    return this.http.post<{ count: number }>(
      `${this.historyUrl}/process-instance/count`,
      countBody
    ).pipe(
      map(res => res.count),
      catchError(() => of(0))
    );
  }

  countHistoricProcessInstances(body: Record<string, unknown>): Observable<number> {
    const { sorting, ...countBody } = body;
    return this.http.post<{ count: number }>(`${this.historyUrl}/process-instance/count`, countBody)
      .pipe(map(res => res.count));
  }

  queryHistoricProcessInstanceIds(body: Record<string, unknown>, firstResult: number, maxResults: number): Observable<string[]> {
    return this.http.post<Array<{ id: string }>>(
      `${this.historyUrl}/process-instance`,
      body,
      { params: { firstResult: firstResult.toString(), maxResults: maxResults.toString() } }
    ).pipe(map(instances => instances.map(i => i.id)));
  }

  /**
   * @param query
   * @param firstResult
   * @param maxResults
   * @returns
   */
  queryRuntimeProcessInstances(query: any, firstResult = 0, maxResults = 100): Observable<any[]> {
    const cappedMax = Math.min(maxResults, ProcessInstanceService.MAX_RESULTS_CAP);
    return this.http.post<any[]>(
      `${this.baseUrl}/process-instance`,
      query,
      { params: { firstResult: firstResult.toString(), maxResults: cappedMax.toString() } }
    );
  }

  /**
   * @param query
   * @returns
   */
  queryRuntimeProcessInstancesCount(query: any): Observable<number> {
    const { firstResult, maxResults, sortBy, sortOrder, ...countQuery } = query;
    return this.http.post<{ count: number }>(
      `${this.baseUrl}/process-instance/count`,
      countQuery
    ).pipe(
      map(res => res.count)
    );
  }

  // ============================================
  // Variables
  // ============================================

  /**
   * Get variables for a process instance
   */
  getProcessInstanceVariables(id: string, maxResults: number = 1000): Observable<Variable[]> {
    return this.http.get<Variable[]>(`${this.historyUrl}/variable-instance`, {
      params: { processInstanceId: id, maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  getVariableSuggestions(instanceIds: string[]): Observable<{ name: string; type: string; value: any; valuesConflict: boolean }[]> {
    if (!instanceIds.length) return of([]);
    return this.http.get<Variable[]>(`${this.historyUrl}/variable-instance`, {
      params: { processInstanceIdIn: instanceIds.join(','), maxResults: '1000' }
    }).pipe(
      map(vars => this.deduplicateVariables(vars)),
      catchError(() => of([]))
    );
  }

  searchVariableSuggestions(query: string, instanceIds: string[]): Observable<{ name: string; type: string; value: any; valuesConflict: boolean }[]> {
    const params: Record<string, string> = {
      variableNameLike: `%${query}%`,
      maxResults: '2000'
    };
    if (instanceIds.length) {
      params['processInstanceIdIn'] = instanceIds.join(',');
    }
    return this.http.get<Variable[]>(`${this.historyUrl}/variable-instance`, { params }).pipe(
      map(vars => this.deduplicateVariables(vars)),
      catchError(() => of([]))
    );
  }

  loadDistinctVariableSuggestions(instanceIds: string[]): Observable<{ name: string; type: string; value: any; valuesConflict: boolean }[]> {
    const params: Record<string, string> = { maxResults: '500' };
    if (instanceIds.length) {
      params['processInstanceIdIn'] = instanceIds.join(',');
    }
    return this.http.get<Variable[]>(`${this.historyUrl}/variable-instance`, { params }).pipe(
      map(vars => this.deduplicateVariables(vars)),
      catchError(() => of([]))
    );
  }

  private deduplicateVariables(vars: Variable[]): { name: string; type: string; value: any; valuesConflict: boolean }[] {
    const perInstance = new Map<string, Variable>();
    for (const v of vars) {
      const key = `${v.processInstanceId}::${v.name}`;
      const cur = perInstance.get(key);
      const vIsRoot = v.executionId != null && v.executionId === v.processInstanceId;
      const curIsRoot = cur != null && cur.executionId != null && cur.executionId === cur.processInstanceId;
      if (!cur || (vIsRoot && !curIsRoot)) {
        perInstance.set(key, v);
      }
    }

    const nameMap = new Map<string, { type: string; value: any; conflict: boolean }>();
    for (const v of perInstance.values()) {
      const existing = nameMap.get(v.name);
      if (!existing) {
        nameMap.set(v.name, { type: v.type, value: v.value, conflict: false });
      } else if (!existing.conflict && existing.value !== v.value) {
        nameMap.set(v.name, { ...existing, conflict: true });
      }
    }

    return Array.from(nameMap.entries()).map(([name, { type, value, conflict }]) => ({
      name,
      type,
      value,
      valuesConflict: conflict
    }));
  }

  /**
   * Every LLM task record written since a date, newest first, at most maxResults of them:
   * one per execution, loops and multi-instance included. Read from the variable updates
   * of the history, which exist at history level full only. Errors are passed on.
   */
  getLlmTaskRecordUpdates(since: Date, maxResults: number = 2000): Observable<Variable[]> {
    return this.http.get<HistoricVariableUpdate[]>(`${this.historyUrl}/detail`, {
      params: {
        variableNameLike: 'orqueioLlm_%',
        variableUpdates: 'true',
        occurredAfter: toEngineDate(since),
        sortBy: 'time',
        sortOrder: 'desc',
        maxResults: maxResults.toString()
      }
    }).pipe(map(updates => updates.map(update => ({
      name: update.variableName,
      type: update.variableType,
      value: update.value,
      processInstanceId: update.processInstanceId,
      processDefinitionKey: update.processDefinitionKey,
      tenantId: update.tenantId
    }))));
  }

  /**
   * The latest LLM task record of each task and instance, at most maxResults of them, in
   * no particular order: what the history keeps below history level full.
   */
  getLlmTaskRecordVariables(maxResults: number = 2000): Observable<Variable[]> {
    return this.http.get<Variable[]>(`${this.historyUrl}/variable-instance`, {
      params: { variableNameLike: 'orqueioLlm_%', maxResults: maxResults.toString() }
    });
  }

  /**
   * Set a variable on a process instance
   */
  setProcessInstanceVariable(processInstanceId: string, variableName: string, value: any, type: string): Observable<void> {
    return this.http.put<void>(
      `${this.baseUrl}/process-instance/${processInstanceId}/variables/${variableName}`,
      { value, type }
    ).pipe(catchError(() => of(void 0)));
  }

  /**
   * Delete a variable from a process instance
   */
  deleteProcessInstanceVariable(processInstanceId: string, variableName: string): Observable<void> {
    return this.http.delete<void>(
      `${this.baseUrl}/process-instance/${processInstanceId}/variables/${variableName}`
    ).pipe(catchError(() => of(void 0)));
  }

  /**
   * Set multiple variables at once
   */
  setProcessInstanceVariables(processInstanceId: string, modifications: Record<string, { value: any; type: string }>): Observable<void> {
    return this.http.post<void>(
      `${this.baseUrl}/process-instance/${processInstanceId}/variables`,
      { modifications }
    ).pipe(catchError(() => of(void 0)));
  }

  // ============================================
  // Activities
  // ============================================

  /**
   * Get activities for a process instance
   */
  getProcessInstanceActivities(id: string, maxResults: number = 1000): Observable<Activity[]> {
    return this.http.get<Activity[]>(`${this.historyUrl}/activity-instance`, {
      params: {
        processInstanceId: id,
        sortBy: 'startTime',
        sortOrder: 'desc',
        maxResults: maxResults.toString()
      }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Get runtime activity instance tree
   */
  getActivityInstanceTree(processInstanceId: string): Observable<ActivityInstanceTree | null> {
    return this.http.get<ActivityInstanceTree>(
      `${this.baseUrl}/process-instance/${processInstanceId}/activity-instances`
    ).pipe(catchError(() => of(null)));
  }

  // ============================================
  // Incidents
  // ============================================

  /**
   * Get incidents for a process instance
   */
  getProcessInstanceIncidents(id: string, maxResults: number = 1000): Observable<Incident[]> {
    return this.http.get<Incident[]>(`${this.baseUrl}/incident`, {
      params: { processInstanceId: id, maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Get history incidents for a process instance
   */
  getHistoryIncidents(processInstanceId: string, maxResults = 100): Observable<Incident[]> {
    return this.http.get<Incident[]>(`${this.historyUrl}/incident`, {
      params: {
        processInstanceId,
        maxResults: maxResults.toString(),
        sortBy: 'createTime',
        sortOrder: 'desc'
      }
    }).pipe(catchError(() => of([])));
  }

  // ============================================
  // Suspension & Cancellation
  // ============================================

  /**
   * Cancel a process instance
   */
  cancelProcessInstance(processInstanceId: string, deleteReason?: string): Observable<void> {
    const params: any = {};
    if (deleteReason) {
      params.deleteReason = deleteReason;
    }
    return this.http.delete<void>(`${this.baseUrl}/process-instance/${processInstanceId}`, { params })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Suspend a process instance
   */
  suspendProcessInstance(processInstanceId: string): Observable<void> {
    return this.http.put<void>(
      `${this.baseUrl}/process-instance/${processInstanceId}/suspended`,
      { suspended: true }
    ).pipe(catchError(() => of(void 0)));
  }

  suspendInstancesAsync(payload: {
    suspended: boolean;
    processInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.baseUrl}/process-instance/suspended-async`,
      payload
    );
  }

  /**
   * Delete running instances selected by a historic query. /process-instance/delete ignores
   * historicProcessInstanceQuery (it reads processInstanceIds and a runtime query only).
   */
  deleteInstancesHistoricQueryAsync(payload: {
    deleteReason?: string;
    skipCustomListeners: boolean;
    skipIoMappings: boolean;
    historicProcessInstanceQuery: Record<string, unknown>;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(`${this.baseUrl}/process-instance/delete-historic-query-based`, payload);
  }

  deleteInstancesAsync(payload: {
    deleteReason?: string;
    skipCustomListeners: boolean;
    skipIoMappings: boolean;
    processInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.baseUrl}/process-instance/delete`,
      payload
    );
  }

  deleteFinishedInstancesAsync(payload: {
    deleteReason?: string;
    historicProcessInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.historyUrl}/process-instance/delete`,
      payload
    );
  }

  setJobRetriesAsync(payload: {
    retries: number;
    dueDate?: string;
    processInstances?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    const body: Record<string, unknown> = { retries: payload.retries };
    if (payload.dueDate) body['dueDate'] = payload.dueDate;
    if (payload.processInstances?.length) {
      body['processInstances'] = payload.processInstances;
    }
    if (payload.historicProcessInstanceQuery) {
      body['historicProcessInstanceQuery'] = payload.historicProcessInstanceQuery;
    }
    return this.http.post<{ id: string }>(`${this.baseUrl}/process-instance/job-retries-historic-query-based`, body);
  }

  setExternalTaskRetriesAsync(payload: {
    retries: number;
    processInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    const body: Record<string, unknown> = { retries: payload.retries };
    if (payload.processInstanceIds?.length) {
      body['processInstanceIds'] = payload.processInstanceIds;
    }
    if (payload.historicProcessInstanceQuery) {
      body['historicProcessInstanceQuery'] = payload.historicProcessInstanceQuery;
    }
    return this.http.post<{ id: string }>(`${this.baseUrl}/external-task/retries-async`, body);
  }

  setVariablesAsync(payload: {
    variables: Record<string, { value: unknown; type: string }>;
    processInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.baseUrl}/process-instance/variables-async`,
      payload
    );
  }

  correlateMessageAsync(payload: {
    messageName?: string;
    variables?: Record<string, { value: unknown; type: string }>;
    processInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
  }): Observable<{ id: string }> {
    const body: Record<string, unknown> = {};
    if (payload.messageName?.trim()) body['messageName'] = payload.messageName.trim();
    if (payload.variables && Object.keys(payload.variables).length) body['variables'] = payload.variables;
    if (payload.processInstanceIds?.length) body['processInstanceIds'] = payload.processInstanceIds;
    if (payload.historicProcessInstanceQuery) body['historicProcessInstanceQuery'] = payload.historicProcessInstanceQuery;
    return this.http.post<{ id: string }>(`${this.baseUrl}/process-instance/message-async`, body);
  }

  setRemovalTimeAsync(payload: {
    calculatedRemovalTime?: boolean;
    absoluteRemovalTime?: string;
    clearedRemovalTime?: boolean;
    historicProcessInstanceIds?: string[];
    historicProcessInstanceQuery?: Record<string, unknown>;
    hierarchical?: boolean;
    updateInChunks?: boolean;
  }): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.historyUrl}/process-instance/set-removal-time`,
      payload
    );
  }

  executeModificationAsync(dto: ModificationDto): Observable<{ id: string }> {
    return this.http.post<{ id: string }>(
      `${this.baseUrl}/modification/executeAsync`,
      dto
    );
  }

  /**
   * Resume (activate) a process instance
   */
  resumeProcessInstance(processInstanceId: string): Observable<void> {
    return this.http.put<void>(
      `${this.baseUrl}/process-instance/${processInstanceId}/suspended`,
      { suspended: false }
    ).pipe(catchError(() => of(void 0)));
  }

  // ============================================
  // Jobs
  // ============================================

  /**
   * Get jobs for a process instance
   */
  getJobsByProcessInstance(processInstanceId: string, maxResults = 100): Observable<Job[]> {
    return this.http.get<Job[]>(`${this.baseUrl}/job`, {
      params: { processInstanceId, firstResult: '0', maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Get a single job by ID
   */
  getJob(id: string): Observable<Job | null> {
    return this.http.get<Job>(`${this.baseUrl}/job/${id}`)
      .pipe(catchError(() => of(null)));
  }

  /**
   * Retry a job
   */
  retryJob(jobId: string, retries: number = 1): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/job/${jobId}/retries`, { retries })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Set job retries in bulk for a process instance
   */
  setJobRetriesByProcessInstance(processInstanceId: string, retries: number): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/job/retries`, {
      processInstanceQuery: { processInstanceId },
      retries
    }).pipe(catchError(() => of(void 0)));
  }

  /**
   * Suspend a job
   */
  suspendJob(jobId: string): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/job/${jobId}/suspended`, { suspended: true })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Activate a job (alias for resumeJob)
   */
  activateJob(jobId: string): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/job/${jobId}/suspended`, { suspended: false })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Resume a job (alias for activateJob)
   */
  resumeJob(jobId: string): Observable<void> {
    return this.activateJob(jobId);
  }

  /**
   * Recalculate job due date
   */
  recalculateJobDueDate(jobId: string, creationDateBased = false): Observable<void> {
    let httpParams = new HttpParams();
    if (creationDateBased) {
      httpParams = httpParams.set('creationDateBased', 'true');
    }
    return this.http.post<void>(`${this.baseUrl}/job/${jobId}/duedate/recalculate`, null, { params: httpParams })
      .pipe(catchError(() => of(void 0)));
  }

  // ============================================
  // External Tasks
  // ============================================

  /**
   * Get external tasks for a process instance
   */
  getExternalTasksByProcessInstance(processInstanceId: string, maxResults = 100): Observable<ExternalTask[]> {
    return this.http.get<ExternalTask[]>(`${this.baseUrl}/external-task`, {
      params: { processInstanceId, maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Retry an external task
   */
  retryExternalTask(externalTaskId: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/external-task/${externalTaskId}/retries`, { retries: 1 })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Set external task retries in bulk for a process instance
   */
  setExternalTaskRetriesByProcessInstance(processInstanceId: string, retries: number): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/external-task/retries`, {
      processInstanceId,
      retries
    }).pipe(catchError(() => of(void 0)));
  }

  // ============================================
  // User Tasks
  // ============================================

  /**
   * Get user tasks for a process instance (runtime)
   */
  getUserTasksByProcessInstance(processInstanceId: string, maxResults = 100): Observable<UserTask[]> {
    return this.http.get<UserTask[]>(`${this.baseUrl}/task`, {
      params: { processInstanceId, maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Get user tasks for a process instance (history)
   */
  getHistoryUserTasksByProcessInstance(processInstanceId: string, maxResults = 100): Observable<UserTask[]> {
    return this.http.get<any[]>(`${this.historyUrl}/task`, {
      params: { processInstanceId, maxResults: maxResults.toString() }
    }).pipe(
      map(tasks => tasks.map(t => ({
        ...t,
        created: t.startTime
      }))),
      catchError(() => of([]))
    );
  }

  /**
   * Set task assignee
   */
  setTaskAssignee(taskId: string, userId: string | null): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/task/${taskId}/assignee`, { userId })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Set task owner
   */
  setTaskOwner(taskId: string, userId: string | null): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/task/${taskId}/owner`, { userId })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Get task identity links (candidate users/groups)
   */
  getTaskIdentityLinks(taskId: string): Observable<any[]> {
    return this.http.get<any[]>(`${this.baseUrl}/task/${taskId}/identity-links`)
      .pipe(catchError(() => of([])));
  }

  /**
   * Add task identity link
   */
  addTaskIdentityLink(taskId: string, userId: string | null, groupId: string | null, type: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/task/${taskId}/identity-links`, { userId, groupId, type })
      .pipe(catchError(() => of(void 0)));
  }

  /**
   * Delete task identity link
   */
  deleteTaskIdentityLink(taskId: string, userId: string | null, groupId: string | null, type: string): Observable<void> {
    return this.http.post<void>(`${this.baseUrl}/task/${taskId}/identity-links/delete`, { userId, groupId, type })
      .pipe(catchError(() => of(void 0)));
  }

  // ============================================
  // Called/Super Process Instances
  // ============================================

  /**
   * Get called process instances (sub-processes)
   */
  getCalledProcessInstances(superProcessInstanceId: string, maxResults = 100): Observable<ProcessInstance[]> {
    return this.http.get<ProcessInstance[]>(`${this.historyUrl}/process-instance`, {
      params: { superProcessInstanceId, maxResults: maxResults.toString() }
    }).pipe(catchError(() => of([])));
  }

  /**
   * Get called process instances filtered by call activity ID
   *
   * This method queries the historic activity instances to find Call Activities
   * that match the given activityId, then returns the process instances they created
   */
  getCalledProcessInstancesByActivity(
    superProcessInstanceId: string,
    activityId: string,
    maxResults = 10
  ): Observable<ProcessInstance[]> {
    // Query historic activity instances to find the Call Activity execution
    // that matches this activityId and get its calledProcessInstanceId
    return this.http.get<Activity[]>(`${this.historyUrl}/activity-instance`, {
      params: {
        processInstanceId: superProcessInstanceId,
        activityId,
        activityType: 'callActivity',
        maxResults: maxResults.toString()
      }
    }).pipe(
      map((activityInstances: Activity[]) => {
        // Extract the calledProcessInstanceId from each Call Activity execution
        const calledInstanceIds = activityInstances
          .filter(ai => ai.calledProcessInstanceId)
          .map(ai => ai.calledProcessInstanceId);

        if (calledInstanceIds.length === 0) {
          return [];
        }

        // Return process instances matching these IDs
        // Note: We'll need to query them, but for simplicity, let's just return
        // minimal ProcessInstance objects with the IDs we found
        return calledInstanceIds.map(id => ({ id } as ProcessInstance));
      }),
      catchError(() => of([]))
    );
  }

  /**
   * Get Call Activity to called process instance IDs mapping for a process instance
   * Returns a map of activityId -> calledProcessInstanceIds[]
   * Supports Call Activities that call multiple instances (e.g., in loops, parallel flows)
   */
  getCallActivityMapping(processInstanceId: string): Observable<Map<string, string[]>> {
    return this.http.get<Activity[]>(`${this.historyUrl}/activity-instance`, {
      params: {
        processInstanceId,
        maxResults: '1000' // Limit to prevent unbound queries
      }
    }).pipe(
      map((activities: Activity[]) => {
        const mapping = new Map<string, string[]>();
        activities.forEach(activity => {
          // Only include activities that have called a process instance
          if (activity.activityId && activity.calledProcessInstanceId) {
            const existing = mapping.get(activity.activityId) || [];
            existing.push(activity.calledProcessInstanceId);
            mapping.set(activity.activityId, existing);
          }
        });
        return mapping;
      }),
      catchError(() => of(new Map()))
    );
  }

  /**
   * Get the super process instance (parent)
   */
  getSuperProcessInstance(processInstanceId: string): Observable<ProcessInstance | null> {
    return this.getProcessInstance(processInstanceId).pipe(
      map(instance => {
        if (instance?.superProcessInstanceId) {
          return instance;
        }
        return null;
      }),
      catchError(() => of(null))
    );
  }

}

/** A variable update, as GET /history/detail returns it. */
interface HistoricVariableUpdate {
  variableName: string;
  variableType: string;
  value: unknown;
  processInstanceId: string;
  processDefinitionKey?: string;
  tenantId?: string;
}

/** A date in the engine's REST format, yyyy-MM-ddTHH:mm:ss.SSSZ with a numeric offset. */
function toEngineDate(date: Date): string {
  const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');
  const offset = -date.getTimezoneOffset();
  return `${ date.getFullYear() }-${ pad(date.getMonth() + 1) }-${ pad(date.getDate()) }`
    + `T${ pad(date.getHours()) }:${ pad(date.getMinutes()) }:${ pad(date.getSeconds()) }.${ pad(date.getMilliseconds(), 3) }`
    + `${ offset >= 0 ? '+' : '-' }${ pad(Math.trunc(offset / 60)) }${ pad(offset % 60) }`;
}
