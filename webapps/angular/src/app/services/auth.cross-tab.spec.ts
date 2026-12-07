import 'zone.js';
import 'zone.js/testing';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';

import { AuthService } from './auth';
import { initTestEnvironment } from '../testing/test-utils';

/**
 * Logout or expired session announced by another tab (BroadcastChannel): the handler must never
 * throw, whatever the state of the router, and the channel is closed with the service.
 */
describe('AuthService - logout from another tab', () => {
  beforeAll(() => { initTestEnvironment(); });

  afterEach(() => TestBed.resetTestingModule());

  function createWith(router: unknown): AuthService {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Router, useValue: router }]
    });
    return TestBed.inject(AuthService);
  }

  const channelOf = (service: AuthService): BroadcastChannel | null => (service as any).authChannel;
  const receive = (service: AuthService, type: string) =>
    channelOf(service)!.onmessage!({ data: { type } } as MessageEvent);

  it.each(['logout', 'session_expired'])('%s: router without url (not navigated yet) -> no error, goes to /login', type => {
    const router = { navigate: vi.fn().mockResolvedValue(true) };
    const service = createWith(router);

    expect(() => receive(service, type)).not.toThrow();
    expect(router.navigate).toHaveBeenCalledWith(['/login']);
    expect(service.currentAuthentication).toBeNull();
  });

  it('already on the login page: no navigation', () => {
    const router = { url: '/login?x=1', navigate: vi.fn() };
    const service = createWith(router);

    receive(service, 'logout');

    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('a router that cannot navigate any more (throws or rejects) does not make the handler fail', async () => {
    const throwing = createWith({ url: '/cockpit', navigate: vi.fn(() => { throw new Error('destroyed'); }) });
    expect(() => receive(throwing, 'logout')).not.toThrow();
    TestBed.resetTestingModule();

    const rejecting = createWith({ url: '/cockpit', navigate: vi.fn(() => Promise.reject(new Error('destroyed'))) });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      expect(() => receive(rejecting, 'logout')).not.toThrow();
      await new Promise(resolve => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });

  it('the channel is closed when the service is destroyed (no more messages received)', () => {
    const service = createWith({ url: '/', navigate: vi.fn() });
    const channel = channelOf(service)!;
    const close = vi.spyOn(channel, 'close');

    TestBed.resetTestingModule();

    expect(close).toHaveBeenCalled();
    expect(channel.onmessage).toBeNull();
    expect(channelOf(service)).toBeNull();
  });
});
