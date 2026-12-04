import 'zone.js';
import 'zone.js/testing';
import { Component, ChangeDetectorRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormBuilder } from '@angular/forms';
import { APP_BASE_HREF } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { describe, it, expect, beforeEach, beforeAll, afterEach, vi } from 'vitest';
import { authGuard } from './auth.guard';
import { guestGuard } from './guest.guard';
import { AuthService } from '../services/auth';
import { LoginComponent } from '../components/login/login';
import { toSafeReturnUrl } from '../utils/safe-return-url';
import { initTestEnvironment } from '../testing/test-utils';

@Component({ standalone: true, template: 'page' })
class StubPageComponent {}

const RETURN_URL_KEY = 'orqueio_return_url';

const sharedLink = '/cockpit/processes/migration?source=pd1:1&target=pd1:3'
  + '&criteria=%5B%7B%22field%22:%22stateActive%22,%22values%22:%5B%5D%7D%5D&vnIgnoreCase=true';

/** Return URLs that must never be followed: each one sends the user to the home page. */
const UNSAFE_RETURN_URLS: Array<[string, string]> = [
  ['https absolute URL', 'https://evil.example/cockpit'],
  ['http absolute URL', 'http://evil.example/'],
  ['protocol-relative URL', '//evil.example/cockpit'],
  ['javascript: URL', 'javascript:alert(1)'],
  ['JavaScript: URL (case, spaces)', ' JaVaScRiPt:alert(1)'],
  ['data: URL', 'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='],
  ['UNC-like \\\\host', '\\\\evil.example\\share'],
  ['slash-backslash /\\host', '/\\evil.example/'],
  ['backslash inside the path', '/cockpit\\..\\..\\x'],
  ['dot segments leaving the base href', '/../../other-app/'],
  ['encoded dot segments leaving the base href', '/%2e%2e/%2e%2e/other-app/'],
  ['relative path (no leading slash)', 'cockpit/processes'],
  ['tab/newline smuggling', '/\t/evil.example'],
  ['the login page itself', '/login?x=1']
];

describe('toSafeReturnUrl', () => {
  describe('application served under /orqueio/app/ (production)', () => {
    const base = 'https://bpm.example/orqueio/app/';

    it.each([
      ['home', '/'],
      ['shared migration link', sharedLink],
      ['route with fragment', '/cockpit/processes/instance/pi-1#variables'],
      ['tasklist route', '/tasklist/f-1/t-2']
    ])('accepts a route of the application: %s', (_name, url) => {
      expect(toSafeReturnUrl(url, base)).toBe(url);
    });

    it.each(UNSAFE_RETURN_URLS)('rejects %s', (_name, url) => {
      expect(toSafeReturnUrl(url, base)).toBe('/');
    });

    it('rejects null, undefined and empty values', () => {
      expect(toSafeReturnUrl(null, base)).toBe('/');
      expect(toSafeReturnUrl(undefined, base)).toBe('/');
      expect(toSafeReturnUrl('', base)).toBe('/');
    });
  });

  describe('application served under / (ng serve)', () => {
    const base = 'http://localhost:4200/';

    it('accepts the shared link', () => {
      expect(toSafeReturnUrl(sharedLink, base)).toBe(sharedLink);
    });

    it.each(UNSAFE_RETURN_URLS)('rejects %s', (_name, url) => {
      expect(toSafeReturnUrl(url, base)).toBe('/');
    });
  });
});

describe('AuthService return URL with the production base href /orqueio/app/', () => {
  beforeAll(() => { initTestEnvironment(); });

  let authService: AuthService;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: APP_BASE_HREF, useValue: '/orqueio/app/' }
      ]
    });
    authService = TestBed.inject(AuthService);
  });

  afterEach(() => {
    sessionStorage.clear();
    TestBed.resetTestingModule();
  });

  it('keeps a route of the application', () => {
    authService.saveReturnUrl(sharedLink);
    expect(authService.hasReturnUrl()).toBe(true);
    expect(authService.consumeReturnUrl()).toBe(sharedLink);
    expect(authService.hasReturnUrl()).toBe(false);
  });

  it.each(UNSAFE_RETURN_URLS)('rejects %s, also when written directly in sessionStorage', (_name, url) => {
    authService.saveReturnUrl(url);
    expect(authService.hasReturnUrl()).toBe(false);

    sessionStorage.setItem(RETURN_URL_KEY, url);
    expect(authService.consumeReturnUrl()).toBe('/');
  });
});

/**
 * A shared link opened by a user who is not logged in (another browser, another user) goes
 * through the login page: after login the user lands on the full link, query string included,
 * and never on a URL outside the application. Real AuthService (sessionStorage), stubbed backend.
 */
describe('Return URL after login (password, SSO, guest guard)', () => {
  beforeAll(() => { initTestEnvironment(); });

  let authService: AuthService;
  let router: Router;
  let authenticated: boolean;

  beforeEach(async () => {
    sessionStorage.clear();
    authenticated = false;

    await TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          { path: 'login', component: StubPageComponent, canActivate: [guestGuard] },
          { path: 'cockpit/processes/migration', component: StubPageComponent, canActivate: [authGuard] },
          { path: '', component: StubPageComponent },
          { path: '**', redirectTo: '' }
        ])
      ]
    }).compileComponents();

    authService = TestBed.inject(AuthService);
    router = TestBed.inject(Router);
    vi.spyOn(authService, 'currentAuthentication', 'get')
      .mockImplementation(() => (authenticated ? { name: 'demo' } as any : null));
    vi.spyOn(authService, 'getAuthentication')
      .mockImplementation(() => of(authenticated ? { name: 'demo' } as any : null));
    vi.spyOn(authService, 'emitLoginRequired').mockImplementation(() => undefined);
    vi.spyOn(authService, 'login').mockImplementation(() => {
      authenticated = true;
      return of({ name: 'demo' } as any);
    });
    vi.spyOn(authService, 'isSsoSession').mockReturnValue(false);
  });

  afterEach(() => {
    sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
    TestBed.resetTestingModule();
  });

  function createLoginComponent(): LoginComponent {
    const login = new LoginComponent(
      TestBed.inject(FormBuilder),
      authService,
      router,
      {} as any,
      { addError: vi.fn() } as any,
      { instant: (key: string) => key } as any,
      {} as any,
      { markForCheck: vi.fn(), detectChanges: vi.fn() } as unknown as ChangeDetectorRef
    );
    login.loginForm = TestBed.inject(FormBuilder).group({ username: ['demo'], password: ['demo'] });
    return login;
  }

  async function passwordLogin(harness: RouterTestingHarness): Promise<void> {
    createLoginComponent().onSubmit();
    await harness.fixture.whenStable();
  }

  async function ssoCallback(harness: RouterTestingHarness): Promise<void> {
    authenticated = true;
    vi.mocked(authService.isSsoSession).mockReturnValue(true);
    vi.spyOn(authService, 'clearSsoMarker').mockImplementation(() => undefined);
    window.history.replaceState(null, '', '/login');
    (createLoginComponent() as any).handleOAuth2Callback();
    await harness.fixture.whenStable();
  }

  async function guestGuardRedirect(): Promise<RouterTestingHarness> {
    authenticated = true;
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/login');
    return harness;
  }

  describe('the shared link survives the login', () => {
    it('the auth guard saves the whole link, query string included', async () => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(sharedLink);

      expect(sessionStorage.getItem(RETURN_URL_KEY)).toBe(sharedLink);
      expect(router.url).toBe('/login');
    });

    it('password login goes back to the shared link', async () => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(sharedLink);
      await passwordLogin(harness);

      expect(router.url).toBe(sharedLink);
      expect(router.parseUrl(router.url).queryParams['criteria']).toBe('[{"field":"stateActive","values":[]}]');
    });

    it('SSO login goes back to the shared link', async () => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(sharedLink);
      await ssoCallback(harness);

      expect(router.url).toBe(sharedLink);
    });

    it('an authenticated user sent to /login is redirected to the shared link (guest guard)', async () => {
      sessionStorage.setItem(RETURN_URL_KEY, sharedLink);
      await guestGuardRedirect();

      expect(router.url).toBe(sharedLink);
    });

    it('password login without a pending link goes to the home page as before', async () => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/login');
      await passwordLogin(harness);

      expect(router.url).toBe('/');
    });
  });

  describe('a return URL outside the application leads to the home page', () => {
    it.each(UNSAFE_RETURN_URLS)('password login: %s', async (_name, url) => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl('/login');
      sessionStorage.setItem(RETURN_URL_KEY, url);
      const navigateByUrl = vi.spyOn(router, 'navigateByUrl');
      await passwordLogin(harness);

      expect(navigateByUrl).toHaveBeenCalledWith('/');
      expect(router.url).toBe('/');
      expect(sessionStorage.getItem(RETURN_URL_KEY)).toBeNull();
    });

    it.each(UNSAFE_RETURN_URLS)('SSO login: %s', async (_name, url) => {
      const harness = await RouterTestingHarness.create();
      sessionStorage.setItem(RETURN_URL_KEY, url);
      const navigateByUrl = vi.spyOn(router, 'navigateByUrl');
      await ssoCallback(harness);

      expect(navigateByUrl).toHaveBeenCalledWith('/');
      expect(router.url).toBe('/');
    });

    it.each(UNSAFE_RETURN_URLS)('guest guard: %s', async (_name, url) => {
      sessionStorage.setItem(RETURN_URL_KEY, url);
      await guestGuardRedirect();

      expect(router.url).toBe('/');
    });

    it.each(UNSAFE_RETURN_URLS)('is not even saved: %s', (_name, url) => {
      authService.saveReturnUrl(url);
      expect(sessionStorage.getItem(RETURN_URL_KEY)).toBeNull();
    });
  });

  it('why the query is kept: a full URL passed as a router command would encode "?"', () => {
    expect(router.serializeUrl(router.createUrlTree([sharedLink]))).not.toBe(sharedLink);
    expect(router.parseUrl(sharedLink).queryParams['source']).toBe('pd1:1');
  });
});
