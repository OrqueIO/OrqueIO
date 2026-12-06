import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  HttpEvent, HttpHandlerFn, HttpInterceptorFn, HttpRequest, HttpResponse, HttpErrorResponse,
  provideHttpClient, withInterceptors
} from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { ProcessMigrationWizardComponent } from './process-migration-wizard.component';
import { TranslateService } from '../../../../i18n/translate.service';
import { initTestEnvironment } from '../../../../testing/test-utils';

const en: { [key: string]: string } = JSON.parse(
  readFileSync(join(__dirname, '../../../../../assets/i18n/en.json'), 'utf-8')
);

function translate(key: string, params?: Record<string, string>): string {
  let text = en[key] ?? key;
  for (const name of Object.keys(params ?? {})) {
    text = text.replace(new RegExp(`{{${name}}}`, 'g'), params![name]);
  }
  return text;
}

const SOURCE = { id: 'OrderProcess:1:a', key: 'OrderProcess', name: 'Order Process', version: 1 };
const TARGET = { id: 'OrderProcess:2:b', key: 'OrderProcess', name: 'Order Process', version: 2 };

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="t">
  <bpmn:process id="OrderProcess" isExecutable="true">
    <bpmn:userTask id="Task_A" name="Task A" />
  </bpmn:process>
</bpmn:definitions>`;


class FakeEngine {
  running = new Set<string>();
  failSelectionCheck = false;
  failNextExecution = false;
  readonly requests: { method: string; url: string; body: any }[] = [];

  executions(): { method: string; url: string; body: any }[] {
    return this.requests.filter(r => /\/migration\/execute(Async)?$/.test(r.url));
  }

  selectionChecks(): { method: string; url: string; body: any }[] {
    return this.requests.filter(r => /\/process-instance$/.test(r.url) && r.body?.processInstanceIds && r.body?.processDefinitionId);
  }

  readonly interceptor: HttpInterceptorFn = (req: HttpRequest<unknown>, _next: HttpHandlerFn): Observable<HttpEvent<unknown>> => {
    const url = req.url;
    const body: any = req.body;
    this.requests.push({ method: req.method, url, body });
    const ok = (value: unknown) => of(new HttpResponse({ status: 200, body: value }));
    const sorted = () => [...this.running].sort();

    if (url.endsWith('/process-definition/statistics')) {
      return ok([SOURCE, TARGET].map(def => ({ id: def.id, instances: 0, failedJobs: 0, incidents: [], definition: def })));
    }
    if (/\/process-definition\/[^/]+\/xml$/.test(url)) return ok({ id: 'x', bpmn20Xml: XML });
    if (/\/process-definition\/[^/]+\/statistics$/.test(url)) return ok([{ id: 'Task_A', instances: this.running.size, failedJobs: 0, incidents: [] }]);
    if (url.endsWith('/migration/generate')) {
      return ok({
        sourceProcessDefinitionId: SOURCE.id,
        targetProcessDefinitionId: TARGET.id,
        instructions: [{ sourceActivityIds: ['Task_A'], targetActivityIds: ['Task_A'], updateEventTrigger: false }]
      });
    }
    if (url.endsWith('/migration/validate')) return ok({ instructionReports: [], variableReports: {} });
    if (url.endsWith('/migration/execute')) {
      if (this.failNextExecution) {
        this.failNextExecution = false;
        return throwError(() => new HttpErrorResponse({ status: 500, url, error: { message: 'engine unavailable' } }));
      }
      return of(new HttpResponse({ status: 204, body: null }));
    }
    if (url.endsWith('/migration/executeAsync')) return ok({ id: 'batch-1' });
    if (url.endsWith('/process-instance/count')) return ok({ count: this.running.size });
    if (url.endsWith('/process-instance') && req.method === 'POST') {
      if (body?.processInstanceIds) {
        if (this.failSelectionCheck) {
          return throwError(() => new HttpErrorResponse({ status: 500, url }));
        }
        const onSource = body.processDefinitionId === SOURCE.id;
        return ok((body.processInstanceIds as string[]).filter(id => onSource && this.running.has(id))
          .map(id => ({ id, definitionId: SOURCE.id, suspended: false })));
      }
      const first = Number(req.params.get('firstResult') ?? 0);
      const max = Number(req.params.get('maxResults') ?? 100);
      return ok(sorted().slice(first, first + max).map(id => ({ id, definitionId: SOURCE.id, suspended: false })));
    }
    if (url.includes('/authorization/check')) return ok({ authorized: true });
    return ok(req.method === 'GET' ? [] : []);
  };
}

describe('ProcessMigrationWizardComponent - Execute click checks the selection (real wizard, real DOM)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<ProcessMigrationWizardComponent>;
  let component: ProcessMigrationWizardComponent;
  let engine: FakeEngine;

  beforeEach(async () => {
    engine = new FakeEngine();
    engine.running = new Set(['pi-01', 'pi-02', 'pi-03']);
    await TestBed.configureTestingModule({
      imports: [ProcessMigrationWizardComponent],
      providers: [
        provideHttpClient(withInterceptors([engine.interceptor])),
        provideRouter([]),
        { provide: TranslateService, useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), instant: translate } }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  const el = (): HTMLElement => fixture.nativeElement;
  const text = (node: Element | null | undefined): string => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const buttonWithText = (label: string): HTMLButtonElement | undefined =>
    Array.from(el().querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(b => text(b).includes(label));
  const executeButton = (): HTMLButtonElement => buttonWithText(en['migration.confirm.executeMigration'])!;
  const query = (testId: string): HTMLElement | null => el().querySelector(`[data-testid="${testId}"]`);
  const shownCount = (): string => text(el().querySelector('app-migration-confirm-step .count-number'));

  async function settle(ms = 0): Promise<void> {
    fixture.detectChanges();
    if (ms > 0) await vi.advanceTimersByTimeAsync(ms);
    await fixture.whenStable();
    fixture.detectChanges();
  }

  async function goToConfirm(selected: string[], asyncMode: boolean, beforeConfirm?: () => void): Promise<void> {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fixture = TestBed.createComponent(ProcessMigrationWizardComponent);
    component = fixture.componentInstance;
    await settle();

    component.onSourceKeyChange(SOURCE.key);
    component.onSourceVersionChange(SOURCE.version);
    component.onTargetKeyChange(TARGET.key);
    component.onTargetVersionChange(TARGET.version);
    await settle(1000);

    buttonWithText(en['migration.setVariables'])!.click();
    await settle();
    expect(component.currentStep()).toBe(2);

    buttonWithText(en['migration.selectInstances'])!.click();
    await settle();
    expect(component.currentStep()).toBe(3);

    for (const id of selected) {
      (el().querySelector(`tbody input[aria-label="${translate('migration.instances.selectInstance', { id })}"]`) as HTMLInputElement).click();
      await settle();
    }
    beforeConfirm?.();
    (el().querySelector('app-migration-instances-step .footer-right .btn-primary') as HTMLButtonElement).click();
    await settle();
    expect(component.currentStep()).toBe(4);

    const asyncCheckbox = query('async-option')?.querySelector('input') as HTMLInputElement | null;
    if (asyncCheckbox && asyncCheckbox.checked !== asyncMode) {
      asyncCheckbox.click();
      await settle();
    }
    if (!beforeConfirm) {
      expect(executeButton().disabled).toBe(false);
    }
  }

  const removedInConfirm = (): string =>
    text(query('migration-selection-removed')?.querySelector('.banner-content span'));
  const skippedIds = (): string[] =>
    Array.from(el().querySelectorAll('[data-testid="skipped-row"] .skipped-id')).map(td => text(td));
  const tiles = (): string =>
    ['selected', 'migrated', 'skipped'].map(t => text(query(`results-tile-${t}`)?.querySelector('.results-tile-value'))).join(' | ');
  const migratedTileLabel = (): string => text(query('results-tile-migrated')?.querySelector('.results-tile-label'));

  describe.each([
    ['synchronous', false, '/migration/execute', 'Migrated'],
    ['asynchronous', true, '/migration/executeAsync', 'Sent to the batch']
  ])('%s', (_label, asyncMode, endpoint, migratedLabel) => {
    it('instance deleted AFTER arriving on Confirm: one click checks, removes it and migrates the other one', async () => {
      await goToConfirm(['pi-01', 'pi-02'], asyncMode as boolean);
      expect(shownCount()).toBe('2');
      expect(query('migration-selection-removed')).toBeNull();
      const checksBeforeClick = engine.selectionChecks().length;

      engine.running.delete('pi-02');
      executeButton().click();
      await settle();

      const checkIndex = engine.requests.indexOf(engine.selectionChecks().at(-1)!);
      const executeIndex = engine.requests.indexOf(engine.executions()[0]);
      expect(engine.selectionChecks().length).toBe(checksBeforeClick + 1);
      expect(engine.selectionChecks().at(-1)!.body.processInstanceIds).toEqual(['pi-01', 'pi-02']);
      expect(checkIndex).toBeLessThan(executeIndex);

      expect(engine.executions()).toHaveLength(1);
      expect(engine.executions()[0].url.endsWith(endpoint as string)).toBe(true);
      expect(engine.executions()[0].body.processInstanceIds).toEqual(['pi-01']);
      expect(component.currentStep()).toBe(5);

      expect(skippedIds()).toEqual(['pi-02']);
      expect(tiles()).toBe('2 | 1 | 1');
      expect(migratedTileLabel()).toBe(migratedLabel);
    });

    it('instance deleted BEFORE arriving on Confirm: message and count 1 in Confirm, then the same message in Results', async () => {
      await goToConfirm(['pi-01', 'pi-02'], asyncMode as boolean, () => engine.running.delete('pi-02'));

      expect(removedInConfirm()).toBe(translate('migration.selection.removed', { count: '1' }));
      expect(shownCount()).toBe('1');
      expect(engine.executions()).toHaveLength(0);

      executeButton().click();
      await settle();

      expect(engine.executions()).toHaveLength(1);
      expect(engine.executions()[0].body.processInstanceIds).toEqual(['pi-01']);
      expect(skippedIds()).toEqual(['pi-02']);
      expect(tiles()).toBe('2 | 1 | 1');
      expect(migratedTileLabel()).toBe(migratedLabel);
    });

    it('nothing removed: no message in Results', async () => {
      await goToConfirm(['pi-01', 'pi-02'], asyncMode as boolean);
      executeButton().click();
      await settle();

      expect(engine.executions()[0].body.processInstanceIds).toEqual(['pi-01', 'pi-02']);
      expect(query('results-summary-card')).toBeNull();
    });

    it('every selected instance ended: noneLeft message, Execute disabled, nothing sent', async () => {
      await goToConfirm(['pi-01', 'pi-02'], asyncMode as boolean);

      engine.running.delete('pi-01');
      engine.running.delete('pi-02');
      executeButton().click();
      await settle();

      expect(text(query('migration-selection-removed'))).toContain(en['migration.selection.noneLeft']);
      expect(shownCount()).toBe('0');
      expect(executeButton().disabled).toBe(true);
      expect(component.currentStep()).toBe(4);
      executeButton().click();
      await settle();
      expect(engine.executions()).toHaveLength(0);
    });

    it('the check fails at click time: checkFailed message with Retry, nothing sent', async () => {
      await goToConfirm(['pi-01'], asyncMode as boolean);

      engine.failSelectionCheck = true;
      executeButton().click();
      await settle();

      expect(text(query('migration-selection-check-failed'))).toContain(en['migration.selection.checkFailed']);
      expect(executeButton().disabled).toBe(true);
      expect(engine.executions()).toHaveLength(0);

      engine.failSelectionCheck = false;
      (query('migration-selection-check-failed')!.querySelector('button') as HTMLButtonElement).click();
      await settle();
      expect(query('migration-selection-check-failed')).toBeNull();
      expect(engine.executions()).toHaveLength(0);

      executeButton().click();
      await settle();
      expect(engine.executions()).toHaveLength(1);
      expect(engine.executions()[0].body.processInstanceIds).toEqual(['pi-01']);
    });
  });

  it('many removed instances: every id is listed in the skipped table', async () => {
    engine.running = new Set(['pi-01', 'pi-02', 'pi-03', 'pi-04', 'pi-05']);
    await goToConfirm(['pi-01', 'pi-02', 'pi-03', 'pi-04', 'pi-05'], false);

    ['pi-02', 'pi-03', 'pi-04', 'pi-05'].forEach(id => engine.running.delete(id));
    executeButton().click();
    await settle();

    expect(engine.executions()[0].body.processInstanceIds).toEqual(['pi-01']);
    expect(skippedIds()).toEqual(['pi-02', 'pi-03', 'pi-04', 'pi-05']);
    expect(tiles()).toBe('5 | 1 | 4');
  });

  it('Retry of step 5 (real button): an instance that ended since is dropped, the others are migrated at once', async () => {
    await goToConfirm(['pi-01', 'pi-02'], false);
    engine.failNextExecution = true;
    executeButton().click();
    await settle();
    expect(engine.executions()).toHaveLength(1);
    expect(component.currentStep()).toBe(5);
    const checksBeforeRetry = engine.selectionChecks().length;

    engine.running.delete('pi-02');
    (query('retry-btn') as HTMLButtonElement).click();
    await settle();

    expect(engine.selectionChecks().length).toBe(checksBeforeRetry + 1);
    expect(engine.executions()).toHaveLength(2);
    expect(engine.executions()[1].body.processInstanceIds).toEqual(['pi-01']);
    expect(component.currentStep()).toBe(5);
    expect(skippedIds()).toEqual(['pi-02']);
    expect(tiles()).toBe('2 | 1 | 1');
  });

  it('Retry of step 5 when every instance ended: nothing sent, Confirm shows noneLeft', async () => {
    await goToConfirm(['pi-01', 'pi-02'], false);
    engine.failNextExecution = true;
    executeButton().click();
    await settle();

    engine.running.clear();
    (query('retry-btn') as HTMLButtonElement).click();
    await settle();

    expect(engine.executions()).toHaveLength(1);
    expect(component.currentStep()).toBe(4);
    expect(text(query('migration-selection-removed'))).toContain(en['migration.selection.noneLeft']);
    expect(executeButton().disabled).toBe(true);
  });

  it('Retry of step 5 when the check fails: nothing sent, checkFailed shown, Retry still available', async () => {
    await goToConfirm(['pi-01', 'pi-02'], false);
    engine.failNextExecution = true;
    executeButton().click();
    await settle();

    engine.failSelectionCheck = true;
    (query('retry-btn') as HTMLButtonElement).click();
    await settle();

    expect(engine.executions()).toHaveLength(1);
    expect(component.currentStep()).toBe(5);
    expect(text(query('results-selection-check-failed'))).toBe(en['migration.selection.checkFailed']);
    expect(query('retry-btn')).not.toBeNull();

    engine.failSelectionCheck = false;
    (query('retry-btn') as HTMLButtonElement).click();
    await settle();
    expect(engine.executions()).toHaveLength(2);
    expect(query('results-selection-check-failed')).toBeNull();
  });

  it('Retry of step 5 (real button) with every instance still running sends the same instances', async () => {
    await goToConfirm(['pi-01', 'pi-02'], false);
    engine.failNextExecution = true;
    executeButton().click();
    await settle();

    (query('retry-btn') as HTMLButtonElement).click();
    await settle();

    expect(engine.executions()).toHaveLength(2);
    expect(engine.executions()[1].body.processInstanceIds).toEqual(['pi-01', 'pi-02']);
    expect(query('results-summary-card')).toBeNull();
  });
});
