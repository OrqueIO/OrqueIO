import 'zone.js';
import 'zone.js/testing';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { Subject } from 'rxjs';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { PermissionService } from './permission.service';
import { AuthService } from './auth';
import { RESOURCE_TYPE } from '../models/admin/authorization.model';
import { environment } from '../../environments/environment';
import { initTestEnvironment } from '../testing/test-utils';

/**
 * PermissionService.isAuthorized against the real wire format of
 * GET /authorization/check: the engine answers { "authorized": true|false, ... }.
 */
describe('PermissionService - authorization check (HTTP)', () => {
  beforeAll(() => { initTestEnvironment(); });
  const CHECK_URL = `${environment.engineUrl}/default/authorization/check`;
  const KEY = 'sid-7E5764E1-F125-46FD-8D61-E39C866B2877';

  let service: PermissionService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            currentAuthentication: { name: 'jonny1', authorizedApps: ['cockpit'] },
            authEvents$: new Subject()
          }
        }
      ]
    });
    service = TestBed.inject(PermissionService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
  });

  function check(): { result: () => boolean | undefined } {
    let value: boolean | undefined;
    service.isAuthorized('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, KEY).subscribe(v => value = v);
    return { result: () => value };
  }

  function expectCheckRequest() {
    return http.expectOne(req => req.url === CHECK_URL);
  }

  it('sends GET /authorization/check with the exact parameters', () => {
    check();
    const req = expectCheckRequest();
    expect(req.request.method).toBe('GET');
    expect(req.request.withCredentials).toBe(true);
    expect(req.request.params.get('permissionName')).toBe('MIGRATE_INSTANCE');
    expect(req.request.params.get('resourceName')).toBe('processDefinition');
    expect(req.request.params.get('resourceType')).toBe('6');
    expect(req.request.params.get('resourceId')).toBe(KEY);
    expect(req.request.params.keys().sort()).toEqual(['permissionName', 'resourceId', 'resourceName', 'resourceType']);
    req.flush({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: KEY, authorized: true });
  });

  it('{ authorized: true } (real engine response) -> true', () => {
    const c = check();
    expectCheckRequest().flush({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: KEY, authorized: true });
    expect(c.result()).toBe(true);
  });

  it('{ authorized: false } -> false', () => {
    const c = check();
    expectCheckRequest().flush({ permissionName: 'MIGRATE_INSTANCE', resourceName: 'processDefinition', resourceId: KEY, authorized: false });
    expect(c.result()).toBe(false);
  });

  it('a response without "authorized" -> false (never undefined)', () => {
    const c = check();
    expectCheckRequest().flush({ isAuthorized: true });
    expect(c.result()).toBe(false);
  });

  it('403 -> false', () => {
    const c = check();
    expectCheckRequest().flush({ type: 'AuthorizationException' }, { status: 403, statusText: 'Forbidden' });
    expect(c.result()).toBe(false);
  });

  it('500 -> false', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = check();
    expectCheckRequest().flush({ type: 'ProcessEngineException' }, { status: 500, statusText: 'Server Error' });
    expect(c.result()).toBe(false);
    errorSpy.mockRestore();
  });

  it('caches the result: a second check does not call the engine again', () => {
    const first = check();
    expectCheckRequest().flush({ authorized: true });
    expect(first.result()).toBe(true);

    const second = check();
    http.expectNone(req => req.url === CHECK_URL);
    expect(second.result()).toBe(true);
    expect(service.isAuthorizedSync('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, KEY)).toBe(true);
  });

  it('returns false without any request when nobody is authenticated', () => {
    (TestBed.inject(AuthService) as any).currentAuthentication = null;
    const c = check();
    http.expectNone(req => req.url === CHECK_URL);
    expect(c.result()).toBe(false);
  });

  describe('checkAuthorization: a failed check is null, not a denial', () => {
    function checkOrUnknown(): { result: () => boolean | null | undefined } {
      let value: boolean | null | undefined;
      service.checkAuthorization('MIGRATE_INSTANCE', RESOURCE_TYPE.PROCESS_DEFINITION, KEY).subscribe(v => value = v);
      return { result: () => value };
    }

    it('sends the same request as isAuthorized', () => {
      checkOrUnknown();
      const req = expectCheckRequest();
      expect(req.request.withCredentials).toBe(true);
      expect(req.request.params.get('permissionName')).toBe('MIGRATE_INSTANCE');
      expect(req.request.params.get('resourceName')).toBe('processDefinition');
      expect(req.request.params.get('resourceType')).toBe('6');
      expect(req.request.params.get('resourceId')).toBe(KEY);
      req.flush({ authorized: true });
    });

    it('{ authorized: true } -> true, { authorized: false } -> false', () => {
      const granted = checkOrUnknown();
      expectCheckRequest().flush({ authorized: true });
      expect(granted.result()).toBe(true);

      service.invalidateCache();
      const denied = checkOrUnknown();
      expectCheckRequest().flush({ authorized: false });
      expect(denied.result()).toBe(false);
    });

    it('network error -> null, not cached (the next check asks the engine again)', () => {
      const failed = checkOrUnknown();
      expectCheckRequest().error(new ProgressEvent('error'));
      expect(failed.result()).toBeNull();

      const retry = checkOrUnknown();
      expectCheckRequest().flush({ authorized: false });
      expect(retry.result()).toBe(false);
    });

    it('500 -> null, without any console output', () => {
      const errorSpy = vi.spyOn(console, 'error');
      const c = checkOrUnknown();
      expectCheckRequest().flush({ type: 'ProcessEngineException' }, { status: 500, statusText: 'Server Error' });
      expect(c.result()).toBeNull();
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('shares the cache with isAuthorized', () => {
      const first = check();
      expectCheckRequest().flush({ authorized: false });
      expect(first.result()).toBe(false);

      const second = checkOrUnknown();
      http.expectNone(req => req.url === CHECK_URL);
      expect(second.result()).toBe(false);
    });

    it('null without any request when nobody is authenticated', () => {
      (TestBed.inject(AuthService) as any).currentAuthentication = null;
      const c = checkOrUnknown();
      http.expectNone(req => req.url === CHECK_URL);
      expect(c.result()).toBeNull();
    });
  });
});
