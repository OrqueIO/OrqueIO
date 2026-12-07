/**
 * Test: Mode switch scenario - Instances → Query
 *
 * Reproduces user scenario:
 * 1. User selects 2 instances in Instances mode
 * 2. User switches to Query mode
 * 3. User applies State filter
 * 4. User executes operation
 *
 * Expected: Only historicProcessInstanceQuery is sent (no ids)
 */

import { describe, it, expect, vi } from 'vitest';
import { BatchOperationsWizardComponent } from './batch-operations-wizard';
import { anyInstance, wizard } from '../../../../testing/batch-wizard-harness';

describe('BatchOperationsWizardComponent — Mode switch regression', () => {

  it('Query mode ignores selectedIds even if not empty (defensive, real wizard, in-memory engine)', () => {
    const run = wizard({
      operation: 'removal-time-process',
      mode: 'instances',
      instances: [anyInstance('pi-1', { definitionKey: 'invoice' }), anyInstance('pi-2', { definitionKey: 'order' })],
      setup: c => { c.removalTimeMode = 'calculated'; }
    });
    const component = run.component;
    // Step 1: Instances mode with 2 selected ids
    component.selectedIds = new Set(['pi-1', 'pi-2']);
    // Step 2: Query mode set without setMode (selectedIds NOT cleared: defensive case)
    component.mode = 'query';
    // Step 3: State filter
    component.onFilterChange({ criteria: [{ field: 'state', values: ['active'] }, { field: 'processDefinition', values: ['invoice'] }], vnIgnoreCase: false, vvIgnoreCase: false } as any);
    component.selectedIds = new Set(['pi-1', 'pi-2']);

    // Step 4: Continue and execute
    const [sent, ...others] = run.continue().execute().sent();

    // Only the query is sent, NOT ids; the engine selects pi-1 only
    expect(others).toHaveLength(0);
    expect(sent.body.historicProcessInstanceIds).toBeUndefined();
    expect(sent.body.historicProcessInstanceQuery).toEqual({ active: true, unfinished: true, processDefinitionKeyIn: ['invoice'] });
    expect(sent.selected).toEqual(['pi-1']);
  });

  it('setMode() clears selectedIds when switching from Instances to Query', () => {
    const component = Object.create(BatchOperationsWizardComponent.prototype);
    component.mode = 'instances';
    component.selectedIds = new Set(['pi-1', 'pi-2']);
    component.selectedDecisionIds = new Set(['di-1']);
    component.cdr = { markForCheck: vi.fn() };
    component.saveToSessionStorage = vi.fn();

    component.setMode('query');

    expect(component.mode).toBe('query');
    expect(component.selectedIds.size).toBe(0);
    expect(component.selectedDecisionIds.size).toBe(0);
  });
});