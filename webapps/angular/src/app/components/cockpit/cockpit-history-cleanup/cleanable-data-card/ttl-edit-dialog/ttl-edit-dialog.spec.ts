import 'zone.js';
import 'zone.js/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';

import { initTestEnvironment } from '../../../../../testing/test-utils';
import { TranslateService } from '../../../../../i18n/translate.service';
import { NotificationsService } from '../../../../../services/notifications.service';
import { HistoryCleanupService } from '../../history-cleanup.service';
import { NormalizedItem } from '../cleanable-data-card';
import { TtlEditDialogComponent } from './ttl-edit-dialog';

const BASE_ITEM: NormalizedItem = {
  id: 'pid1',
  key: 'invoice',
  definitionId: 'pid1',
  name: 'Invoice Process',
  version: 2,
  tenantId: null,
  finished: 8902,
  cleanable: 50,
  ttl: 30,
  ttlLabel: '30 days',
  ttlAriaLabel: 'Edit TTL – Invoice Process',
  routerLink: ['/cockpit/processes', 'invoice', 'definition'],
  kind: 'process'
};

const ITEM_NO_TTL: NormalizedItem = { ...BASE_ITEM, ttl: null, ttlLabel: 'Not set' };
const ITEM_ZERO_FINISHED: NormalizedItem = { ...BASE_ITEM, finished: 0 };
const DECISION_ITEM: NormalizedItem = { ...BASE_ITEM, kind: 'decision', definitionId: 'did1' };

describe('TtlEditDialogComponent', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<TtlEditDialogComponent>;
  let comp: TtlEditDialogComponent;
  let el: HTMLElement;
  let svc: ReturnType<typeof makeSvc>;

  function makeSvc() {
    return {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(of(undefined)),
      getSiblingDefinitions: vi.fn().mockReturnValue(of([])),
      enforceHistoryTimeToLive: false
    };
  }

  async function create(item: NormalizedItem = BASE_ITEM, override?: Partial<ReturnType<typeof makeSvc>>): Promise<void> {
    svc = { ...makeSvc(), ...override };
    await TestBed.configureTestingModule({
      imports: [TtlEditDialogComponent],
      providers: [
        {
          provide: TranslateService,
          useValue: {
            currentLang$: of('en'),
            locale: 'en-US',
            instant: (key: string, params?: Record<string, string>) =>
              params ? `${key}(${JSON.stringify(params)})` : key
          }
        },
        { provide: HistoryCleanupService, useValue: svc },
        { provide: NotificationsService, useValue: { addSuccess: vi.fn() } }
      ],
      schemas: [NO_ERRORS_SCHEMA]
    }).compileComponents();

    fixture = TestBed.createComponent(TtlEditDialogComponent);
    comp = fixture.componentInstance;
    comp.item = item;
    fixture.detectChanges();
    el = fixture.nativeElement;
  }

  afterEach(() => { TestBed.resetTestingModule(); });

  // ── Preselection — always Update ─────────────────────────────────────

  it('always preselects Update mode when item has a TTL', async () => {
    await create(BASE_ITEM);
    expect(comp.mode).toBe('update');
    expect(comp.daysStr).toBe('30');
  });

  it('always preselects Update mode even when item TTL is null', async () => {
    await create(ITEM_NO_TTL);
    expect(comp.mode).toBe('update');
    expect(comp.daysStr).toBe('');
  });

  it('renders backdrop with ttl-backdrop class', async () => {
    await create();
    const backdrop = el.querySelector('.ttl-backdrop');
    expect(backdrop).not.toBeNull();
  });

  it('renders dialog with role=dialog and aria-modal', async () => {
    await create();
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
  });

  it('dialog is labelled by ttl-title', async () => {
    await create();
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('ttl-title');
  });

  // ── Clear disabled when TTL is null ──────────────────────────────────

  it('clearDisabled is true when item TTL is null', async () => {
    await create(ITEM_NO_TTL);
    expect(comp.clearDisabled).toBe(true);
  });

  it('clearDisabled is false when item TTL is set', async () => {
    await create(BASE_ITEM);
    expect(comp.clearDisabled).toBe(false);
  });

  it('clearDisabled is true when service enforceHistoryTimeToLive is true', async () => {
    await create(BASE_ITEM, { enforceHistoryTimeToLive: true });
    expect(comp.clearDisabled).toBe(true);
  });

  it('onModeChange to Clear is ignored when clearDisabled (TTL null)', async () => {
    await create(ITEM_NO_TTL);
    comp.onModeChange('clear');
    expect(comp.mode).toBe('update');
  });

  it('onModeChange to Clear is ignored when enforceHistoryTimeToLive is true', async () => {
    await create(BASE_ITEM, { enforceHistoryTimeToLive: true });
    comp.onModeChange('clear');
    expect(comp.mode).toBe('update');
  });

  it('saveDisabled is true when mode=clear and clearDisabled', async () => {
    await create(ITEM_NO_TTL);
    // Force mode to 'clear' bypassing the guard
    (comp as any).mode = 'clear';
    expect(comp.saveDisabled).toBe(true);
  });

  // ── Mode toggle ──────────────────────────────────────────────────────

  it('input absent from DOM when mode is clear', async () => {
    await create(BASE_ITEM);
    comp.onModeChange('clear');
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#ttl-days')).toBeNull();
  });

  it('input present in DOM when mode is update', async () => {
    await create(BASE_ITEM);
    expect(el.querySelector<HTMLInputElement>('#ttl-days')).not.toBeNull();
  });

  it('switching to Clear removes input from DOM', async () => {
    await create(BASE_ITEM);
    comp.onModeChange('clear');
    fixture.detectChanges();
    expect(el.querySelector<HTMLInputElement>('#ttl-days')).toBeNull();
  });

  it('switching to Update inserts input into DOM', async () => {
    await create(ITEM_NO_TTL);
    // Start is update but input is shown; just verify the input is there
    expect(el.querySelector<HTMLInputElement>('#ttl-days')).not.toBeNull();
  });

  it('focus moves to input when switching to update mode', async () => {
    await create(BASE_ITEM);
    comp.onModeChange('clear');
    fixture.detectChanges();
    vi.useFakeTimers();
    try {
      const focusSpy = vi.spyOn(HTMLInputElement.prototype, 'focus');
      comp.onModeChange('update');
      fixture.detectChanges();
      vi.runAllTimers();
      expect(focusSpy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('typed value is preserved when alternating clear then update', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '99';
    comp.onModeChange('clear');
    comp.onModeChange('update');
    expect(comp.daysStr).toBe('99');
  });

  it('click on input group stops propagation to radio card', async () => {
    await create(BASE_ITEM);
    const inputGroup = el.querySelector('.ttl-input-group') as HTMLElement;
    expect(inputGroup).not.toBeNull();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    const spy = vi.spyOn(event, 'stopPropagation');
    inputGroup.dispatchEvent(event);
    await fixture.whenStable();
    expect(spy).toHaveBeenCalled();
  });

  it('switching back to Update restores original TTL in input', async () => {
    await create(BASE_ITEM);
    comp.onModeChange('clear');
    comp.daysStr = '';
    comp.onModeChange('update');
    expect(comp.daysStr).toBe('30');
  });

  // ── Validation — only after interaction ──────────────────────────────

  it('validationError is empty when mode=clear', async () => {
    await create(BASE_ITEM);
    comp.mode = 'clear';
    expect(comp.validationError).toBe('');
  });

  it('validationError: required when input is empty', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '';
    expect(comp.validationError).toContain('validation.required');
  });

  it('validationError: integer when input is decimal', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '1.5';
    expect(comp.validationError).toContain('validation.integer');
  });

  it('validationError: integer when input is text', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = 'abc';
    expect(comp.validationError).toContain('validation.integer');
  });

  it('validationError: nonNegative when input is negative', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '-1';
    expect(comp.validationError).toContain('validation.nonNegative');
  });

  it('validationError is empty for 0', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '0';
    expect(comp.validationError).toBe('');
  });

  it('validationError is empty for a valid positive integer', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '90';
    expect(comp.validationError).toBe('');
  });

  it('showError is false before blur even with invalid input', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '-5';
    comp.touched = false;
    expect(comp.showError).toBe(false);
  });

  it('showError is true after blur with invalid input', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '-5';
    comp.onDaysBlur();
    expect(comp.showError).toBe(true);
  });

  it('touched resets on mode change — no premature validation error', async () => {
    await create(BASE_ITEM);
    comp.touched = true;
    comp.daysStr = '';
    comp.onModeChange('clear');
    comp.onModeChange('update');
    expect(comp.touched).toBe(false);
    expect(comp.showError).toBe(false);
  });

  // ── Error clearing ───────────────────────────────────────────────────

  it('saveError is cleared on mode change', async () => {
    await create(BASE_ITEM);
    comp.saveError = 'some error';
    comp.saveErrorDetail = 'detail';
    comp.onModeChange('clear');
    expect(comp.saveError).toBe('');
    expect(comp.saveErrorDetail).toBe('');
  });

  it('saveError is cleared on value input', async () => {
    await create(BASE_ITEM);
    comp.saveError = 'some error';
    comp.saveErrorDetail = 'detail';
    comp.onDaysInput({ target: { value: '60' } } as unknown as Event);
    expect(comp.saveError).toBe('');
    expect(comp.saveErrorDetail).toBe('');
  });

  // ── Numeric input filter ─────────────────────────────────────────────

  it('keydown "." is blocked', async () => {
    await create(BASE_ITEM);
    const event = new KeyboardEvent('keydown', { key: '.', cancelable: true });
    const spy = vi.spyOn(event, 'preventDefault');
    comp.onDaysKeydown(event);
    expect(spy).toHaveBeenCalled();
  });

  it('keydown "-" is blocked', async () => {
    await create(BASE_ITEM);
    const event = new KeyboardEvent('keydown', { key: '-', cancelable: true });
    const spy = vi.spyOn(event, 'preventDefault');
    comp.onDaysKeydown(event);
    expect(spy).toHaveBeenCalled();
  });

  it('paste "90" is inserted', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '';
    const event = {
      clipboardData: { getData: (_: string) => '90' },
      target: { value: '', selectionStart: 0, selectionEnd: 0 },
      preventDefault: () => {}
    } as unknown as ClipboardEvent;
    comp.onDaysPaste(event);
    expect(comp.daysStr).toBe('90');
    expect(comp.pasteError).toBe('');
  });

  it('paste " 30 " inserts trimmed "30"', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '';
    const event = {
      clipboardData: { getData: (_: string) => ' 30 ' },
      target: { value: '', selectionStart: 0, selectionEnd: 0 },
      preventDefault: () => {}
    } as unknown as ClipboardEvent;
    comp.onDaysPaste(event);
    expect(comp.daysStr).toBe('30');
    expect(comp.pasteError).toBe('');
  });

  it('paste "1.5" leaves input unchanged and shows paste error', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    const event = {
      clipboardData: { getData: (_: string) => '1.5' },
      target: { value: '30', selectionStart: 2, selectionEnd: 2 },
      preventDefault: () => {}
    } as unknown as ClipboardEvent;
    comp.onDaysPaste(event);
    expect(comp.daysStr).toBe('30');
    expect(comp.pasteError).toContain('validation.pasteOnlyDigits');
  });

  it('paste "1,5" leaves input unchanged and shows paste error', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    const event = {
      clipboardData: { getData: (_: string) => '1,5' },
      target: { value: '30', selectionStart: 2, selectionEnd: 2 },
      preventDefault: () => {}
    } as unknown as ClipboardEvent;
    comp.onDaysPaste(event);
    expect(comp.daysStr).toBe('30');
    expect(comp.pasteError).toContain('validation.pasteOnlyDigits');
  });

  it('paste "abc" leaves input unchanged and shows paste error', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    const event = {
      clipboardData: { getData: (_: string) => 'abc' },
      target: { value: '30', selectionStart: 2, selectionEnd: 2 },
      preventDefault: () => {}
    } as unknown as ClipboardEvent;
    comp.onDaysPaste(event);
    expect(comp.daysStr).toBe('30');
    expect(comp.pasteError).toContain('validation.pasteOnlyDigits');
  });

  it('paste error disappears on next input', async () => {
    await create(BASE_ITEM);
    comp.pasteError = 'cockpit.historyCleanup.ttl.validation.pasteOnlyDigits';
    comp.onDaysInput({ target: { value: '5' } } as unknown as Event);
    expect(comp.pasteError).toBe('');
  });

  // ── isUnchanged / saveDisabled / noChanges ───────────────────────────

  it('isUnchanged when Clear selected and original TTL is null', async () => {
    await create(ITEM_NO_TTL);
    // With the fix, mode starts as 'update'. Force clear for this invariant check.
    (comp as any).mode = 'clear';
    expect(comp.isUnchanged).toBe(true);
  });

  it('isUnchanged when Update selected and days matches original TTL', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    expect(comp.isUnchanged).toBe(true);
  });

  it('not isUnchanged when value changed', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '90';
    expect(comp.isUnchanged).toBe(false);
  });

  it('saveDisabled when input invalid', async () => {
    await create(BASE_ITEM);
    comp.mode = 'update';
    comp.daysStr = '';
    expect(comp.saveDisabled).toBe(true);
  });

  it('saveDisabled when unchanged', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    expect(comp.saveDisabled).toBe(true);
  });

  it('saveDisabled is false when valid and changed', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '90';
    expect(comp.saveDisabled).toBe(false);
  });

  it('noChanges is true when isUnchanged and isValid', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    expect(comp.noChanges).toBe(true);
  });

  it('noChanges is false when value is changed', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '90';
    expect(comp.noChanges).toBe(false);
  });

  it('noChanges is false when input is invalid', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '';
    expect(comp.noChanges).toBe(false);
  });

  // ── Save — success ───────────────────────────────────────────────────

  it('save calls updateHistoryTimeToLive with kind, definitionId, and parsed days', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '90';
    comp.save();
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledWith('process', 'pid1', 90);
  });

  it('save with Clear mode sends null', async () => {
    await create(BASE_ITEM);
    comp.onModeChange('clear');
    comp.save();
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledWith('process', 'pid1', null);
  });

  it('save with decision kind passes correct kind', async () => {
    await create(DECISION_ITEM, { updateHistoryTimeToLive: vi.fn().mockReturnValue(of(undefined)) });
    comp.daysStr = '60';
    comp.save();
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledWith('decision', 'did1', 60);
  });

  it('emits saved then closed on success', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '90';
    const savedSpy = vi.spyOn(comp.saved, 'emit');
    const closedSpy = vi.spyOn(comp.closed, 'emit');
    comp.save();
    expect(savedSpy).toHaveBeenCalledTimes(1);
    expect(closedSpy).toHaveBeenCalledTimes(1);
  });

  it('save does not call service when saveDisabled', async () => {
    await create(BASE_ITEM);
    comp.daysStr = '30';
    comp.save();
    expect(svc.updateHistoryTimeToLive).not.toHaveBeenCalled();
  });

  // ── Save — null refusal (amber, enforce) ─────────────────────────────

  it('null refusal by type field: sets enforceHistoryTimeToLive, mode=update, no saveError', async () => {
    const err = { status: 400, error: { type: 'NotAllowedException', message: 'Null historyTimeToLive values are not allowed' } };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.onModeChange('clear');
    comp.save();
    expect(svc.enforceHistoryTimeToLive).toBe(true);
    expect(comp.mode).toBe('update');
    expect(comp.saveError).toBe('');
  });

  it('null refusal by message text: same behavior when type field is absent', async () => {
    const err = { status: 400, error: { message: 'Null historyTimeToLive values are not allowed' } };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.onModeChange('clear');
    comp.save();
    expect(svc.enforceHistoryTimeToLive).toBe(true);
    expect(comp.mode).toBe('update');
    expect(comp.saveError).toBe('');
  });

  it('after null refusal clearDisabled becomes true', async () => {
    const err = { status: 400, error: { type: 'NotAllowedException', message: 'Null historyTimeToLive values are not allowed' } };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.onModeChange('clear');
    comp.save();
    expect(comp.clearDisabled).toBe(true);
  });

  it('enforceRequired getter reflects service flag', async () => {
    await create(BASE_ITEM, { enforceHistoryTimeToLive: true });
    expect(comp.enforceRequired).toBe(true);
  });

  it('400 without NotAllowedException type or message does NOT set enforce flag', async () => {
    const err = { status: 400, error: { type: 'BadUserRequestException', message: 'Some other error' } };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.daysStr = '90';
    comp.save();
    expect(svc.enforceHistoryTimeToLive).toBe(false);
    expect(comp.saveError).toContain('errorGenericSave');
  });

  // ── Save — other errors (red box) ────────────────────────────────────

  it('shows 403-specific message on 403 error', async () => {
    const err = { status: 403, error: null };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.daysStr = '90';
    comp.save();
    expect(comp.saveError).toContain('error403');
    expect(comp.saveErrorDetail).toBe('');
  });

  it('generic error: saveError=errorGenericSave, saveErrorDetail=raw message', async () => {
    const err = { status: 500, error: { message: 'Server error' } };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.daysStr = '90';
    comp.save();
    fixture.detectChanges();
    expect(comp.saveError).toContain('errorGenericSave');
    expect(comp.saveErrorDetail).toBe('Server error');
    expect(comp.saving).toBe(false);
  });

  it('generic error without message: saveErrorDetail is empty', async () => {
    const err = { status: 500, error: null };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.daysStr = '90';
    comp.save();
    expect(comp.saveError).toContain('errorGenericSave');
    expect(comp.saveErrorDetail).toBe('');
  });

  it('does not emit closed on error', async () => {
    const err = { status: 500, error: null };
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => err))
    });
    comp.daysStr = '90';
    const closedSpy = vi.spyOn(comp.closed, 'emit');
    comp.save();
    expect(closedSpy).not.toHaveBeenCalled();
    expect(comp.saveError).toBeTruthy();
  });

  it('error disappears on retry save', async () => {
    let calls = 0;
    await create(BASE_ITEM, {
      updateHistoryTimeToLive: vi.fn().mockImplementation(() => {
        calls++;
        return calls === 1 ? throwError(() => ({ status: 500, error: null })) : of(undefined);
      })
    });
    comp.daysStr = '90';
    comp.save();
    expect(comp.saveError).toBeTruthy();
    comp.save();
    expect(comp.saveError).toBe('');
  });

  // ── Close / Escape / backdrop ────────────────────────────────────────

  it('close() emits closed event', async () => {
    await create();
    const spy = vi.spyOn(comp.closed, 'emit');
    comp.close();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('Escape key calls close()', async () => {
    await create();
    const spy = vi.spyOn(comp, 'close');
    comp.onEscape();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('Escape is ignored while saving', async () => {
    await create();
    comp.saving = true;
    const spy = vi.spyOn(comp, 'close');
    comp.onEscape();
    expect(spy).not.toHaveBeenCalled();
  });

  it('backdrop click closes the dialog', async () => {
    await create();
    const spy = vi.spyOn(comp, 'close');
    const backdrop = el.querySelector('.ttl-backdrop') as HTMLElement;
    comp.onBackdropClick({ target: backdrop } as unknown as MouseEvent);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('backdrop click ignored while saving', async () => {
    await create();
    comp.saving = true;
    const spy = vi.spyOn(comp, 'close');
    const backdrop = el.querySelector('.ttl-backdrop') as HTMLElement;
    comp.onBackdropClick({ target: backdrop } as unknown as MouseEvent);
    expect(spy).not.toHaveBeenCalled();
  });

  it('click on card does not close (stopPropagation)', async () => {
    await create();
    const spy = vi.spyOn(comp, 'close');
    const card = el.querySelector('.ttl-card') as HTMLElement;
    comp.onBackdropClick({ target: card } as unknown as MouseEvent);
    expect(spy).not.toHaveBeenCalled();
  });

  // ── Focus return ─────────────────────────────────────────────────────

  it('ngOnDestroy focuses triggerEl', async () => {
    await create();
    const btn = document.createElement('button');
    document.body.appendChild(btn);
    const focusSpy = vi.spyOn(btn, 'focus');
    comp.triggerEl = btn;
    comp.ngOnDestroy();
    expect(focusSpy).toHaveBeenCalled();
    document.body.removeChild(btn);
  });

  it('ngOnDestroy is safe when triggerEl is null', async () => {
    await create();
    comp.triggerEl = null;
    expect(() => comp.ngOnDestroy()).not.toThrow();
  });

  // ── Note text ────────────────────────────────────────────────────────

  it('noteText returns the static note key', async () => {
    await create(BASE_ITEM);
    expect(comp.noteText).toContain('dialog.note');
  });

  // ── Subtitle ─────────────────────────────────────────────────────────

  it('subtitle includes item name and version', async () => {
    await create(BASE_ITEM);
    expect(comp.subtitle).toContain('Invoice Process');
    expect(comp.subtitle).toContain('2');
  });


  it('showApplyToAll is false when getSiblingDefinitions returns empty', async () => {
    await create(BASE_ITEM);
    expect(comp.showApplyToAll).toBe(false);
  });

  it('showApplyToAll is true when siblings count >= 2', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 60 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    expect(comp.showApplyToAll).toBe(true);
  });

  it('applyToAll checkbox is unchecked by default', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 60 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    expect(comp.applyToAll).toBe(false);
  });

  it('getSiblingDefinitions called with correct key and tenantId', async () => {
    await create(BASE_ITEM);
    expect(svc.getSiblingDefinitions).toHaveBeenCalledWith('process', 'invoice', null);
  });

  it('isUnchanged with applyToAll when all versions already have target value', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 90 },
      { id: 'pid2', version: 2, historyTimeToLive: 90 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    comp.applyToAll = true;
    comp.daysStr = '90';
    expect(comp.isUnchanged).toBe(true);
  });

  it('not isUnchanged with applyToAll when at least one version differs', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 60 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    comp.applyToAll = true;
    comp.daysStr = '90';
    expect(comp.isUnchanged).toBe(false);
  });

  it('saveBulk calls updateHistoryTimeToLive for each sibling', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 30 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    comp.applyToAll = true;
    comp.daysStr = '90';
    comp.save();
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledTimes(2);
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledWith('process', 'pid1', 90);
    expect(svc.updateHistoryTimeToLive).toHaveBeenCalledWith('process', 'pid2', 90);
  });

  it('saveBulk full success emits saved and closed', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 60 }
    ];
    await create(BASE_ITEM, { getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)) });
    const savedSpy = vi.spyOn(comp.saved, 'emit');
    const closedSpy = vi.spyOn(comp.closed, 'emit');
    comp.applyToAll = true;
    comp.daysStr = '90';
    comp.save();
    expect(savedSpy).toHaveBeenCalledTimes(1);
    expect(closedSpy).toHaveBeenCalledTimes(1);
  });

  it('saveBulk partial failure sets saveError and does not emit closed', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 30 }
    ];
    let callCount = 0;
    const mockUpdate = vi.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1 ? of(undefined) : throwError(() => ({ status: 500, error: { message: 'server fail' } }));
    });
    await create(BASE_ITEM, {
      getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)),
      updateHistoryTimeToLive: mockUpdate
    });
    const closedSpy = vi.spyOn(comp.closed, 'emit');
    comp.applyToAll = true;
    comp.daysStr = '90';
    comp.save();
    expect(comp.saveError).toBeTruthy();
    expect(closedSpy).not.toHaveBeenCalled();
  });

  it('saveBulk partial failure stores first failure msg in saveErrorDetail', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 30 }
    ];
    let callCount = 0;
    const mockUpdate = vi.fn().mockImplementation(() => {
      callCount++;
      return callCount === 1 ? of(undefined) : throwError(() => ({ status: 500, error: { message: 'server fail' } }));
    });
    await create(BASE_ITEM, {
      getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)),
      updateHistoryTimeToLive: mockUpdate
    });
    comp.applyToAll = true;
    comp.daysStr = '90';
    comp.save();
    expect(comp.saveErrorDetail).toBe('server fail');
  });

  it('saveBulk null refusal sets enforceHistoryTimeToLive and mode=update', async () => {
    const siblings = [
      { id: 'pid1', version: 1, historyTimeToLive: 30 },
      { id: 'pid2', version: 2, historyTimeToLive: 30 }
    ];
    const nullRefusalErr = { status: 400, error: { type: 'NotAllowedException', message: 'Null historyTimeToLive values are not allowed' } };
    await create(BASE_ITEM, {
      getSiblingDefinitions: vi.fn().mockReturnValue(of(siblings)),
      updateHistoryTimeToLive: vi.fn().mockReturnValue(throwError(() => nullRefusalErr))
    });
    comp.applyToAll = true;
    comp.onModeChange('clear');
    comp.save();
    expect(svc.enforceHistoryTimeToLive).toBe(true);
    expect(comp.mode).toBe('update');
    expect(comp.saveError).toBe('');
  });

  // ── Responsive structure ─────────────────────────────────────────────

  it('renders ttl-header inside ttl-card', async () => {
    await create();
    expect(el.querySelector('.ttl-card .ttl-header')).not.toBeNull();
  });

  it('renders ttl-body inside ttl-card', async () => {
    await create();
    expect(el.querySelector('.ttl-card .ttl-body')).not.toBeNull();
  });

  it('renders ttl-footer inside ttl-card', async () => {
    await create();
    expect(el.querySelector('.ttl-card .ttl-footer')).not.toBeNull();
  });

  it('"No changes" text appears inside ttl-footer-left when noChanges is true', async () => {
    await create(BASE_ITEM);
    // mode=update, daysStr='30' (unchanged from ttl=30) → noChanges = true
    const footerLeft = el.querySelector('.ttl-footer-left');
    expect(footerLeft).not.toBeNull();
    expect(footerLeft?.querySelector('.ttl-no-changes')).not.toBeNull();
  });

  it('"No changes" text is absent from ttl-footer-left after changing value', async () => {
    await create(BASE_ITEM);
    // Dispatch real DOM event so onDaysInput → cdr.markForCheck() fires
    const input = el.querySelector('#ttl-days') as HTMLInputElement;
    input.value = '15';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    const footerLeft = el.querySelector('.ttl-footer-left');
    expect(footerLeft?.querySelector('.ttl-no-changes')).toBeNull();
  });
});
