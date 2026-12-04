import 'zone.js';
import 'zone.js/testing';
import { TestBed } from '@angular/core/testing';
import { APP_BASE_HREF, Location } from '@angular/common';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideMockStore, MockStore } from '@ngrx/store/testing';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { BatchPageComponent } from './batch-page';
import * as BatchActions from '../../../../store/cockpit/batch/batch.actions';
import { initTestEnvironment } from '../../../../testing/test-utils';

/**
 * Non-regression of the batch operations link: the selected batch is written in the address bar
 * by the router (?details=&type=), prefixed with the application base href, and the same URL
 * reopens the batch. The migration "Copy filter link" now builds its URL the same way.
 */
describe('BatchPageComponent - shareable URL (non-regression)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let store: MockStore;
  let router: Router;
  let location: Location;

  beforeEach(async () => {
    TestBed.overrideComponent(BatchPageComponent, { set: { template: '', imports: [] } });
    await TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'cockpit/batch', component: BatchPageComponent }]),
        { provide: APP_BASE_HREF, useValue: '/orqueio/app/' },
        provideMockStore({ initialState: {} })
      ]
    }).compileComponents();

    store = TestBed.inject(MockStore);
    vi.spyOn(store, 'dispatch');
    router = TestBed.inject(Router);
    location = TestBed.inject(Location);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  it('selecting a batch writes ?details=&type= under the application prefix', async () => {
    const harness = await RouterTestingHarness.create();
    const page = await harness.navigateByUrl('/cockpit/batch', BatchPageComponent);

    page.onBatchSelect('b-2', 'history');
    await harness.fixture.whenStable();

    expect(router.url).toBe('/cockpit/batch?details=b-2&type=history');
    expect(location.prepareExternalUrl(router.url)).toBe('/orqueio/app/cockpit/batch?details=b-2&type=history');
  });

  it('opening that URL selects the batch again', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/cockpit/batch?details=b-1&type=runtime', BatchPageComponent);

    expect(store.dispatch).toHaveBeenCalledWith(
      BatchActions.loadBatchDetails({ id: 'b-1', batchType: 'runtime' })
    );
  });
});
