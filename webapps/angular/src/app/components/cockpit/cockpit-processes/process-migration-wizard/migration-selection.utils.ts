import { Observable, forkJoin, map, of } from 'rxjs';

import { ProcessInstanceService } from '../../../../services/process-instance.service';

export interface SelectionCheckResult {
  existing: string[];
  removed: string[];
}

export const SELECTION_CHECK_CHUNK_SIZE = 500;


export function checkSelectedInstances(
  processInstanceService: ProcessInstanceService,
  processInstanceIds: readonly string[],
  sourceDefinitionId: string
): Observable<SelectionCheckResult> {
  const ids = [...new Set(processInstanceIds)];
  if (ids.length === 0) {
    return of({ existing: [], removed: [] });
  }

  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += SELECTION_CHECK_CHUNK_SIZE) {
    chunks.push(ids.slice(i, i + SELECTION_CHECK_CHUNK_SIZE));
  }

  return forkJoin(chunks.map(chunk =>
    processInstanceService.queryRuntimeProcessInstances(
      { processInstanceIds: chunk, processDefinitionId: sourceDefinitionId },
      0,
      chunk.length
    )
  )).pipe(
    map(results => {
      const found = new Set<string>();
      for (const result of results) {
        for (const instance of result ?? []) {
          if (instance?.id) found.add(instance.id);
        }
      }
      return {
        existing: ids.filter(id => found.has(id)),
        removed: ids.filter(id => !found.has(id))
      };
    })
  );
}
