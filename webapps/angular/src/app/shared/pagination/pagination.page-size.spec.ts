import 'zone.js';
import 'zone.js/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { PaginationComponent, PageChangeEvent } from './pagination';
import { TranslateService } from '../../i18n/translate.service';
import { initTestEnvironment } from '../../testing/test-utils';

/**
 * Non-regression of the shared pagination (batch operations, migration step 3):
 * the rows-per-page list emits a numeric size with page 1, and the summary follows the inputs.
 */
describe('PaginationComponent - rows per page (non-regression)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let fixture: ComponentFixture<PaginationComponent>;
  let events: PageChangeEvent[];

  beforeEach(async () => {
    const labels: Record<string, string> = { SHOWING: 'Showing', OF: 'of' };
    await TestBed.configureTestingModule({
      imports: [PaginationComponent],
      providers: [{
        provide: TranslateService,
        useValue: {
          currentLang: 'en',
          currentLang$: new BehaviorSubject('en'),
          instant: (key: string) => labels[key] ?? key
        }
      }]
    }).compileComponents();
    fixture = TestBed.createComponent(PaginationComponent);
    fixture.componentRef.setInput('current', 2);
    fixture.componentRef.setInput('size', 10);
    fixture.componentRef.setInput('total', 35);
    fixture.componentRef.setInput('showSizeSelector', true);
    fixture.componentRef.setInput('availableSizes', [10, 25, 50, 100]);
    events = [];
    fixture.componentInstance.pageChange.subscribe(e => events.push(e));
    fixture.detectChanges();
  });

  afterEach(() => TestBed.resetTestingModule());

  const text = (selector: string): string =>
    (fixture.nativeElement.querySelector(selector)?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const select = (): HTMLSelectElement => fixture.nativeElement.querySelector('.page-size-select');

  it.each([25, 50, 100])('choosing %i emits page 1 with a numeric size', size => {
    select().value = String(size);
    select().dispatchEvent(new Event('change'));

    expect(events).toEqual([{ current: 1, size }]);
    expect(typeof events[0].size).toBe('number');
  });

  it('choosing the current size emits nothing', () => {
    select().value = '10';
    select().dispatchEvent(new Event('change'));
    expect(events).toEqual([]);
  });

  it('the summary and the page indicator follow the size given by the parent', () => {
    expect(text('.pagination-summary')).toBe('Showing 11-20 of 35');
    expect(text('.page-indicator')).toBe('2 / 4');

    fixture.componentRef.setInput('current', 1);
    fixture.componentRef.setInput('size', 25);
    fixture.detectChanges();
    expect(text('.pagination-summary')).toBe('Showing 1-25 of 35');
    expect(text('.page-indicator')).toBe('1 / 2');
    expect(select().value).toBe('25');
  });
});
