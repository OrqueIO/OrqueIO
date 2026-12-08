import 'zone.js';
import 'zone.js/testing';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';

import { CockpitService, EventSubscription, MESSAGE_SUBSCRIPTIONS_MAX_RESULTS } from './cockpit.service';
import { initTestEnvironment } from '../testing/test-utils';

describe('CockpitService - Event Subscriptions API', () => {
  beforeAll(() => initTestEnvironment());

  let service: CockpitService;
  let httpMock: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [CockpitService]
    });

    service = TestBed.inject(CockpitService);
    httpMock = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    httpMock.verify();
  });

  describe('getEventSubscriptions', () => {
    it('should call API with correct query parameters', async () => {
      const params = {
        processInstanceId: 'test-instance-123',
        activityId: 'MessageCatch',
        eventType: 'message',
        firstResult: 0,
        maxResults: 50
      };

      const mockSubscriptions: EventSubscription[] = [
        {
          id: 'sub-1',
          eventType: 'message',
          eventName: 'OrderMessage',
          executionId: 'exec-1',
          processInstanceId: params.processInstanceId,
          activityId: params.activityId,
          createdDate: '2024-01-01',
          tenantId: null
        }
      ];

      const promise = new Promise<void>((resolve) => {
        service.getEventSubscriptions(params).subscribe(subscriptions => {
          expect(subscriptions).toEqual(mockSubscriptions);
          expect(subscriptions[0].eventName).toBe('OrderMessage');
          resolve();
        });
      });

      const req = httpMock.expectOne((request) => {
        return request.url.includes('/event-subscription') &&
               request.params.get('processInstanceId') === params.processInstanceId &&
               request.params.get('activityId') === params.activityId &&
               request.params.get('eventType') === params.eventType &&
               request.params.get('firstResult') === params.firstResult.toString() &&
               request.params.get('maxResults') === params.maxResults.toString();
      });

      expect(req.request.method).toBe('GET');
      req.flush(mockSubscriptions);

      await promise;
    });

    it('should include all required parameters in query string', async () => {
      const params = {
        processInstanceId: 'instance-456',
        activityId: 'Activity_1',
        eventType: 'message',
        firstResult: 0,
        maxResults: 50
      };

      const promise = new Promise<void>((resolve) => {
        service.getEventSubscriptions(params).subscribe(() => {
          resolve();
        });
      });

      const req = httpMock.expectOne(r => r.url.includes('/event-subscription'));
      expect(req.request.params.has('processInstanceId')).toBe(true);
      expect(req.request.params.has('activityId')).toBe(true);
      expect(req.request.params.has('eventType')).toBe(true);
      expect(req.request.params.has('firstResult')).toBe(true);
      expect(req.request.params.has('maxResults')).toBe(true);

      req.flush([]);

      await promise;
    });

    it('should return empty array on API error (catchError fallback)', async () => {
      const params = {
        processInstanceId: 'test-instance-123',
        activityId: 'MessageCatch',
        eventType: 'message',
        firstResult: 0,
        maxResults: 50
      };

      const promise = new Promise<void>((resolve) => {
        service.getEventSubscriptions(params).subscribe(subscriptions => {
          expect(subscriptions).toEqual([]);
          resolve();
        });
      });

      const req = httpMock.expectOne(r => r.url.includes('/event-subscription'));
      req.flush('Server error', { status: 500, statusText: 'Internal Server Error' });

      await promise;
    });

    it('should return empty array when no subscriptions exist', async () => {
      const params = {
        processInstanceId: 'test-instance-123',
        activityId: 'MessageCatch',
        eventType: 'message',
        firstResult: 0,
        maxResults: 50
      };

      const promise = new Promise<void>((resolve) => {
        service.getEventSubscriptions(params).subscribe(subscriptions => {
          expect(subscriptions).toEqual([]);
          expect(subscriptions.length).toBe(0);
          resolve();
        });
      });

      const req = httpMock.expectOne(r => r.url.includes('/event-subscription'));
      req.flush([]);

      await promise;
    });

    it('should handle multiple event subscriptions', async () => {
      const params = {
        processInstanceId: 'test-instance-123',
        activityId: 'MessageCatch',
        eventType: 'message',
        firstResult: 0,
        maxResults: 50
      };

      const mockSubscriptions: EventSubscription[] = [
        {
          id: 'sub-1',
          eventType: 'message',
          eventName: 'OrderMessage-1',
          executionId: 'exec-1',
          processInstanceId: params.processInstanceId,
          activityId: params.activityId,
          createdDate: '2024-01-01',
          tenantId: null
        },
        {
          id: 'sub-2',
          eventType: 'message',
          eventName: 'OrderMessage-2',
          executionId: 'exec-2',
          processInstanceId: params.processInstanceId,
          activityId: params.activityId,
          createdDate: '2024-01-02',
          tenantId: null
        }
      ];

      const promise = new Promise<void>((resolve) => {
        service.getEventSubscriptions(params).subscribe(subscriptions => {
          expect(subscriptions.length).toBe(2);
          expect(subscriptions[0].eventName).toBe('OrderMessage-1');
          expect(subscriptions[1].eventName).toBe('OrderMessage-2');
          resolve();
        });
      });

      const req = httpMock.expectOne(r => r.url.includes('/event-subscription'));
      req.flush(mockSubscriptions);

      await promise;
    });
  });

  describe('getProcessInstanceMessageSubscriptions', () => {
    it('sends one GET /event-subscription for the message subscriptions of the instance, bounded', async () => {
      const subscriptions: EventSubscription[] = [
        { id: 's1', eventType: 'message', eventName: 'invoiceReceived', executionId: 'e1', processInstanceId: 'pi-1', activityId: 'Receive_1', createdDate: '' }
      ];
      const promise = new Promise<EventSubscription[]>(resolve => service.getProcessInstanceMessageSubscriptions('pi-1').subscribe(resolve));

      const req = httpMock.expectOne(r => r.url.endsWith('/event-subscription'));
      expect(req.request.method).toBe('GET');
      expect(req.request.params.keys().sort()).toEqual(['eventType', 'firstResult', 'maxResults', 'processInstanceId']);
      expect(req.request.params.get('processInstanceId')).toBe('pi-1');
      expect(req.request.params.get('eventType')).toBe('message');
      expect(req.request.params.get('firstResult')).toBe('0');
      // the engine refuses an unbounded query ("An unbound number of results is forbidden!")
      expect(req.request.params.get('maxResults')).toBe(String(MESSAGE_SUBSCRIPTIONS_MAX_RESULTS));
      req.flush(subscriptions);

      expect(await promise).toEqual(subscriptions);
    });

    it('lets an error through (unlike getEventSubscriptions), so that "no message" and "could not check" differ', async () => {
      const promise = new Promise<unknown>(resolve => service.getProcessInstanceMessageSubscriptions('pi-1').subscribe({
        next: () => resolve('next'),
        error: err => resolve(err)
      }));

      httpMock.expectOne(r => r.url.endsWith('/event-subscription'))
        .flush('Server error', { status: 500, statusText: 'Internal Server Error' });

      const result: any = await promise;
      expect(result).not.toBe('next');
      expect(result.status).toBe(500);
    });
  });
});
