import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  HttpErrorResponse, HttpEvent, HttpHandlerFn, HttpInterceptorFn, HttpRequest, HttpResponse,
  provideHttpClient, withInterceptors
} from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

import { MigrationResultsStepComponent, COPIED_FEEDBACK_MS } from './migration-results-step.component';
import { MigrationExecutionResult } from './migration-execution-result.model';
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

const ids = (n: number) => Array.from({ length: n }, (_, i) => `pi-${String(i + 1).padStart(2, '0')}`);

describe('MigrationResultsStepComponent - skipped instances', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<MigrationResultsStepComponent>;
  let moved: Map<string, string>;
  let historyStates: Map<string, string>;
  let failReasons: boolean;
  let failHistory: boolean;
  let failDefinitions: boolean;
  let reasonRequests: any[];
  let historyRequests: any[];
  let definitionRequests: string[];
  const DEFINITIONS: Record<string, { id: string; key: string; name: string; version: number }> = {
    'migrationTest1:1:a': { id: 'migrationTest1:1:a', key: 'migrationTest1', name: 'Migration Test 1', version: 1 },
    'invoice:4:b': { id: 'invoice:4:b', key: 'invoice', name: 'Invoice Receipt', version: 4 }
  };
  let clipboard: ReturnType<typeof vi.fn>;

  const engine: HttpInterceptorFn = (req: HttpRequest<unknown>, _next: HttpHandlerFn): Observable<HttpEvent<unknown>> => {
    const body: any = req.body;
    if (req.url.endsWith('/history/process-instance') && body?.processInstanceIds) {
      historyRequests.push(body);
      if (failHistory) return throwError(() => new HttpErrorResponse({ status: 500, url: req.url }));
      return of(new HttpResponse({
        status: 200,
        body: (body.processInstanceIds as string[]).filter(id => historyStates.has(id)).map(id => ({ id, state: historyStates.get(id) }))
      }));
    }
    if (req.url.endsWith('/process-instance') && body?.processInstanceIds) {
      reasonRequests.push(body);
      if (failReasons) return throwError(() => new HttpErrorResponse({ status: 500, url: req.url }));
      return of(new HttpResponse({
        status: 200,
        body: (body.processInstanceIds as string[]).filter(id => moved.has(id)).map(id => ({ id, definitionId: moved.get(id) }))
      }));
    }
    if (req.url.endsWith('/process-definition') && req.params.has('processDefinitionIdIn')) {
      const ids = req.params.get('processDefinitionIdIn')!.split(',');
      definitionRequests.push(ids.join(','));
      if (failDefinitions) return throwError(() => new HttpErrorResponse({ status: 500, url: req.url }));
      return of(new HttpResponse({ status: 200, body: ids.map(id => DEFINITIONS[id]).filter(Boolean) }));
    }
    return of(new HttpResponse({ status: 200, body: [] }));
  };

  beforeEach(async () => {
    moved = new Map();
    historyStates = new Map();
    failReasons = false;
    failHistory = false;
    failDefinitions = false;
    reasonRequests = [];
    historyRequests = [];
    definitionRequests = [];
    clipboard = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: clipboard }, configurable: true });
    await TestBed.configureTestingModule({
      imports: [MigrationResultsStepComponent],
      providers: [
        provideHttpClient(withInterceptors([engine])),
        provideRouter([]),
        { provide: TranslateService, useValue: { currentLang: 'en', currentLang$: new BehaviorSubject('en'), instant: translate } }
      ]
    }).compileComponents();
  });

  afterEach(() => {
    vi.useRealTimers();
    TestBed.resetTestingModule();
  });

  function render(options: {
    mode: 'sync' | 'async';
    removed?: string[];
    sent?: number;
    queryCounts?: { matched: number; migrated: number } | null;
  }): void {
    const removed = options.removed ?? [];
    const sent = options.sent ?? 2;
    const result: MigrationExecutionResult = options.mode === 'sync'
      ? { kind: 'sync-done', count: options.queryCounts ? options.queryCounts.migrated : sent }
      : { kind: 'async-started', batchId: 'batch-7' };
    fixture = TestBed.createComponent(MigrationResultsStepComponent);
    fixture.componentRef.setInput('result', result);
    fixture.componentRef.setInput('targetKey', 'migrationTest1');
    fixture.componentRef.setInput('sourceKey', 'migrationTest1');
    fixture.componentRef.setInput('sourceVersion', 3);
    fixture.componentRef.setInput('targetVersion', 2);
    fixture.componentRef.setInput('removedIds', removed);
    fixture.componentRef.setInput('sentCount', options.queryCounts ? null : sent);
    fixture.componentRef.setInput('queryCounts', options.queryCounts ?? null);
    fixture.detectChanges();
    fixture.detectChanges();
  }

  const el = (): HTMLElement => fixture.nativeElement;
  const text = (node: Element | null | undefined): string => (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const q = (testId: string): HTMLElement | null => el().querySelector(`[data-testid="${testId}"]`);
  const tile = (name: string) => ({
    label: text(q(`results-tile-${name}`)?.querySelector('.results-tile-label')),
    value: text(q(`results-tile-${name}`)?.querySelector('.results-tile-value'))
  });
  const rows = () => Array.from(el().querySelectorAll('[data-testid="skipped-row"]')) as HTMLTableRowElement[];

  describe.each(['sync', 'async'] as const)('%s', mode => {
    it('0 skipped: current result unchanged (no tiles, no box, footer outside the card)', () => {
      render({ mode, removed: [] });

      expect(q('results-summary-card')).toBeNull();
      expect(q('results-tiles')).toBeNull();
      expect(q('skipped-box')).toBeNull();
      expect(q(mode === 'sync' ? 'result-sync-done' : 'result-async-started')).not.toBeNull();
      if (mode === 'sync') {
        expect(text(q('result-sync-done')?.querySelector('.result-title'))).toBe(en['migration.results.syncDone.title']);
        expect(text(q('sync-done-subtext'))).toBe(en['migration.results.syncDone.subtext']);
      }
      expect(el().querySelector('.step-footer')).not.toBeNull();
      expect(reasonRequests).toHaveLength(0);
    });

    it('1 skipped: header, tiles, bar, open box with the reason, mode note, footer in the card', () => {
      render({ mode, removed: ['pi-09'], sent: 1 });

      expect(text(q('results-summary-title'))).toBe(
        translate(mode === 'sync' ? 'migration.results.skipped.titleSync' : 'migration.results.skipped.titleAsync', { count: '1' }));
      expect(text(q('results-summary-subtitle')))
        .toMatch(new RegExp(`^migrationTest1 v3 → v2 · ${mode === 'sync' ? 'Synchronous' : 'Asynchronous'} · \\d{1,2}:\\d{2}`));
      expect(el().querySelector('.results-summary-icon')).not.toBeNull();

      expect(tile('selected')).toEqual({ label: 'Selected', value: '2' });
      expect(tile('migrated')).toEqual({ label: mode === 'sync' ? 'Migrated' : 'Sent to the batch', value: '1' });
      expect(tile('skipped')).toEqual({ label: 'Skipped', value: '1' });

      const bar = q('results-bar')!;
      expect(bar.getAttribute('role')).toBe('img');
      expect(bar.getAttribute('aria-label')).toBe(mode === 'sync'
        ? '1 of 2 selected instances migrated, 1 skipped'
        : '1 of 2 selected instances sent to the batch, 1 skipped');
      expect(q('results-bar-migrated')!.style.width).toBe('50%');
      expect(q('results-bar-skipped')!.style.width).toBe('50%');

      const box = q('skipped-box') as HTMLDetailsElement;
      expect(box.tagName).toBe('DETAILS');
      expect(box.open).toBe(true);
      expect(text(q('skipped-box-title'))).toBe('1 selected instance(s) were not migrated');
      expect(text(q('skipped-box-text'))).toBe(en['migration.results.skipped.boxText']);
      expect(text(q('skipped-box-toggle'))).toBe('Hide details');

      expect(reasonRequests).toEqual([{ processInstanceIds: ['pi-09'] }]);
      expect(rows().map(r => text(r.querySelector('.skipped-id')))).toEqual(['pi-09']);
      expect(text(rows()[0].querySelector('[data-testid="skipped-reason"]'))).toBe('No longer running');
      const copy = rows()[0].querySelector('[data-testid="skipped-copy-btn"]') as HTMLButtonElement;
      expect(copy.tagName).toBe('BUTTON');
      expect(copy.getAttribute('aria-label')).toBe('Copy instance ID');
      expect(q('skipped-table-wrapper')!.classList.contains('skipped-table-wrapper--scroll')).toBe(false);

      if (mode === 'sync') {
        expect(text(q('results-mode-note'))).toBe(en['migration.results.note.sync']);
        expect(text(q('view-migrated-instances-link'))).toBe(en['migration.results.syncDone.viewMigratedInstances']);
      } else {
        expect(text(q('results-mode-note'))).toContain('batch-7');
        expect(q('results-batch-link')!.getAttribute('href')).toContain('/cockpit/batch?details=batch-7&type=runtime');
        expect(q('observe-progress-link')).not.toBeNull();
      }
      expect(el().querySelector('.results-summary-footer [data-testid="start-new-migration-btn"]')).not.toBeNull();
      expect(el().querySelector('.step-footer')).toBeNull();
      expect(el().textContent).not.toContain('All remaining instances were migrated together, or none were.');
    });

    it('12 skipped: every id listed, the table scrolls, reasons per id, Copy all', async () => {
      const removed = ids(12);
      moved = new Map([['pi-03', 'migrationTest1:1:a'], ['pi-07', 'invoice:4:b']]);
      render({ mode, removed, sent: 4 });
      await fixture.whenStable();
      fixture.detectChanges();

      expect(text(q('results-summary-title'))).toContain('12 instance(s) skipped');
      expect([tile('selected').value, tile('migrated').value, tile('skipped').value]).toEqual(['16', '4', '12']);
      expect(q('results-bar-migrated')!.style.width).toBe('25%');
      expect(rows()).toHaveLength(12);
      expect(q('skipped-table-wrapper')!.classList.contains('skipped-table-wrapper--scroll')).toBe(true);
      expect(q('skipped-table-wrapper')!.getAttribute('tabindex')).toBe('0');
      expect(reasonRequests).toHaveLength(1);
      expect(historyRequests).toEqual([{ processInstanceIds: removed.filter(id => !moved.has(id)) }]);
      expect(definitionRequests).toEqual(['migrationTest1:1:a,invoice:4:b']);
      const reasons = Object.fromEntries(rows().map(r => [text(r.querySelector('.skipped-id')), text(r.querySelector('[data-testid="skipped-reason"]'))]));
      expect(reasons['pi-03']).toBe('Moved to version v1');
      expect(reasons['pi-07']).toBe('Moved to Invoice Receipt v4');
      expect(reasons['pi-01']).toBe('No longer running');
      expect(reasons['pi-12']).toBe('No longer running');

      vi.useFakeTimers();
      (q('skipped-copy-all') as HTMLButtonElement).click();
      await vi.advanceTimersByTimeAsync(0);
      fixture.detectChanges();
      expect(clipboard).toHaveBeenCalledWith(removed.join('\n'));
      expect(text(q('skipped-copied'))).toBe('Copied');
      expect(q('skipped-copied')!.getAttribute('role')).toBe('status');
      await vi.advanceTimersByTimeAsync(COPIED_FEEDBACK_MS);
      fixture.detectChanges();
      expect(q('skipped-copied')).toBeNull();
    });
  });

  it('visual markers: bold versions, blue / amber dots, amber dot in the reason, neutral Copy all button', () => {
    render({ mode: 'sync', removed: ['pi-01'], sent: 1 });

    expect(Array.from(q('results-summary-subtitle')!.querySelectorAll('strong.results-summary-version')).map(s => text(s)))
      .toEqual(['v3', 'v2']);
    expect(q('results-tile-selected')!.querySelector('.results-dot')).toBeNull();
    expect(q('results-tile-migrated')!.querySelector('.results-dot.results-dot--migrated')).not.toBeNull();
    expect(q('results-tile-skipped')!.querySelector('.results-dot.results-dot--skipped')).not.toBeNull();
    expect(['selected', 'migrated', 'skipped'].map(t => q(`results-tile-${t}`)!.className)).toEqual(['results-tile', 'results-tile', 'results-tile']);
    expect(rows()[0].querySelector('[data-testid="skipped-reason"] .skipped-reason-dot')).not.toBeNull();
    const copyAll = q('skipped-copy-all') as HTMLButtonElement;
    expect(copyAll.tagName).toBe('BUTTON');
    expect(copyAll.classList.contains('btn-ghost')).toBe(false);
    expect(q('start-new-migration-btn')!.classList.contains('btn-ghost')).toBe(true);
    expect(q('view-migrated-instances-link')!.classList.contains('btn-primary')).toBe(true);
  });

  it('Copy on a row copies its id and shows a check icon', async () => {
    render({ mode: 'sync', removed: ['pi-01', 'pi-02'], sent: 1 });
    const second = rows()[1].querySelector('[data-testid="skipped-copy-btn"]') as HTMLButtonElement;

    second.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(clipboard).toHaveBeenCalledWith('pi-02');
    expect(fixture.componentInstance.copiedId()).toBe('pi-02');
  });

  describe('reasons', () => {
    const reasonsById = () =>
      Object.fromEntries(rows().map(r => [text(r.querySelector('.skipped-id')), text(r.querySelector('[data-testid="skipped-reason"]'))]));

    it('every reason, with one request per API for the removed ids only', () => {
      historyStates = new Map([
        ['pi-01', 'COMPLETED'],
        ['pi-02', 'EXTERNALLY_TERMINATED'],
        ['pi-03', 'INTERNALLY_TERMINATED']
      ]);
      moved = new Map([['pi-05', 'migrationTest1:1:a'], ['pi-06', 'invoice:4:b']]);
      render({ mode: 'sync', removed: ['pi-01', 'pi-02', 'pi-03', 'pi-04', 'pi-05', 'pi-06'], sent: 1 });

      expect(reasonsById()).toEqual({
        'pi-01': 'Completed',
        'pi-02': 'Deleted or canceled',
        'pi-03': 'Terminated by the process',
        'pi-04': 'No longer running',
        'pi-05': 'Moved to version v1',
        'pi-06': 'Moved to Invoice Receipt v4'
      });
      expect(reasonRequests).toEqual([{ processInstanceIds: ['pi-01', 'pi-02', 'pi-03', 'pi-04', 'pi-05', 'pi-06'] }]);
      expect(historyRequests).toEqual([{ processInstanceIds: ['pi-01', 'pi-02', 'pi-03', 'pi-04'] }]);
      expect(definitionRequests).toEqual(['migrationTest1:1:a,invoice:4:b']);
    });

    it('the runtime request fails: "No longer available" for every id, no other request', () => {
      failReasons = true;
      historyStates = new Map([['pi-01', 'COMPLETED']]);
      render({ mode: 'sync', removed: ['pi-01', 'pi-02'], sent: 1 });

      expect(reasonsById()).toEqual({ 'pi-01': 'No longer available', 'pi-02': 'No longer available' });
      expect(historyRequests).toHaveLength(0);
      expect(definitionRequests).toHaveLength(0);
    });

    it('the history request fails: "No longer running" for the ids that no longer run', () => {
      failHistory = true;
      moved = new Map([['pi-02', 'migrationTest1:1:a']]);
      render({ mode: 'sync', removed: ['pi-01', 'pi-02'], sent: 1 });

      expect(reasonsById()).toEqual({ 'pi-01': 'No longer running', 'pi-02': 'Moved to version v1' });
    });

    it('the definition request fails: "Moved to another version" for the moved ids', () => {
      failDefinitions = true;
      moved = new Map([['pi-01', 'invoice:4:b']]);
      historyStates = new Map([['pi-02', 'COMPLETED']]);
      render({ mode: 'sync', removed: ['pi-01', 'pi-02'], sent: 1 });

      expect(reasonsById()).toEqual({ 'pi-01': 'Moved to another version', 'pi-02': 'Completed' });
    });

    it('no history request when every removed id still runs, no definition request when none runs', () => {
      moved = new Map([['pi-01', 'migrationTest1:1:a']]);
      render({ mode: 'sync', removed: ['pi-01'], sent: 1 });
      expect(historyRequests).toHaveLength(0);
      expect(definitionRequests).toHaveLength(1);
    });
  });

  it('the box can be closed and opened again from the keyboard (summary element)', () => {
    render({ mode: 'sync', removed: ['pi-01'], sent: 1 });
    const box = q('skipped-box') as HTMLDetailsElement;
    const summary = box.querySelector('summary')!;
    expect(summary.tagName).toBe('SUMMARY');

    box.open = false;
    box.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(text(q('skipped-box-toggle'))).toBe('Show details');

    box.open = true;
    box.dispatchEvent(new Event('toggle'));
    fixture.detectChanges();
    expect(text(q('skipped-box-toggle'))).toBe('Hide details');
  });

  describe.each(['sync', 'async'] as const)('query mode, %s', mode => {
    it('fewer instances matched at the click: text with the count, no table', () => {
      render({ mode, queryCounts: { matched: 3, migrated: 2 } });

      expect(text(q('results-summary-title'))).toContain('1 instance(s) skipped');
      expect([tile('selected').value, tile('migrated').value, tile('skipped').value]).toEqual(['3', '2', '1']);
      expect(text(q('skipped-box-text'))).toBe(translate('migration.results.skipped.boxTextQuery', { count: '1', matched: '3' }));
      expect(q('skipped-table')).toBeNull();
      expect(q('skipped-box-toggle')).toBeNull();
      expect(q('skipped-copy-all')).toBeNull();
      expect(reasonRequests).toHaveLength(0);
    });

    it('same count at the click: current result unchanged', () => {
      render({ mode, queryCounts: { matched: 2, migrated: 2 } });
      expect(q('results-summary-card')).toBeNull();
    });
  });

  it('failures keep their current display', () => {
    fixture = TestBed.createComponent(MigrationResultsStepComponent);
    fixture.componentRef.setInput('result', { kind: 'failed', status: 500, message: 'boom' });
    fixture.componentRef.setInput('removedIds', ['pi-01']);
    fixture.componentRef.setInput('sentCount', 1);
    fixture.detectChanges();

    expect(q('results-summary-card')).toBeNull();
    expect(q('result-failed')).not.toBeNull();
    expect(q('retry-btn')).not.toBeNull();
  });
});
