import 'zone.js';
import 'zone.js/testing';
import { vi, describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { BpmnViewerComponent } from './bpmn-viewer';
import { TestBed } from '@angular/core/testing';
import { initTestEnvironment } from '../../testing/test-utils';

describe('BpmnViewerComponent — Popover Behavior', () => {
  beforeAll(() => {
    initTestEnvironment();
  });

  let component: BpmnViewerComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BpmnViewerComponent]
    });
    const fixture = TestBed.createComponent(BpmnViewerComponent);
    component = fixture.componentInstance;
    component.isSourceViewer = true;
  });

  afterEach(() => {
    document.querySelectorAll('.bpmn-mapping-popover').forEach(el => el.remove());
  });

  function clickValidBadge(activityId: string, element: { id: string; type: string; businessObject: { name: string } }) {
    component.editableInstructions = [
      { sourceActivityIds: [activityId], targetActivityIds: [`${activityId}_Target`], updateEventTrigger: false }
    ];
    vi.spyOn(component as any, 'getElement').mockReturnValue(element);
    const selected = vi.fn();
    component.selectMappedActivity.subscribe(selected);

    const anchor = document.createElement('button');
    document.body.appendChild(anchor);
    (component as any).onMigrationBadgeClick({ activityId, migrationStatus: 'valid' }, anchor);
    document.body.removeChild(anchor);

    return { popover: document.querySelector('.bpmn-mapping-popover'), selected };
  }

  describe('Tâche valide sans déclencheur', () => {
    it('le clic sur le badge vert n\'ouvre pas de popover et sélectionne la flèche', () => {
      const { popover, selected } = clickValidBadge('Task_Regular', {
        id: 'Task_Regular',
        type: 'bpmn:Task',
        businessObject: { name: 'Regular Task' }
      });

      expect(popover).toBeNull();
      expect(selected).toHaveBeenCalledWith('Task_Regular');
    });
  });

  describe('Passerelles valides', () => {
    it.each([
      ['Gateway_Parallel', 'bpmn:ParallelGateway', 'Parallel Gateway'],
      ['Gateway_Inclusive', 'bpmn:InclusiveGateway', 'Inclusive Gateway'],
      ['Gateway_Exclusive', 'bpmn:ExclusiveGateway', 'Exclusive Gateway']
    ])('%s (%s) : le clic sur le badge vert n\'ouvre pas de popover et sélectionne la flèche', (id, type, name) => {
      const { popover, selected } = clickValidBadge(id, { id, type, businessObject: { name } });

      expect(popover).toBeNull();
      expect(selected).toHaveBeenCalledWith(id);
    });
  });

  describe('ACTUEL: Événements intermédiaires valides avec trigger', () => {
    it('devrait ouvrir popover avec carte de déclencheur pour intermediate message event', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Event_Message'], targetActivityIds: ['Event_Message_Target'], updateEventTrigger: false }
      ];

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:intermediateCatchEvent id="Event_Message" name="Wait for Message">
      <bpmn:messageEventDefinition messageRef="Message_123" />
    </bpmn:intermediateCatchEvent>
  </bpmn:process>
  <bpmn:message id="Message_123" name="MyMessage" />
</bpmn:definitions>`;

      component.xml = xml;

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Event_Message', migrationStatus: 'valid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Event_Message',
        type: 'bpmn:IntermediateCatchEvent',
        businessObject: { name: 'Wait for Message' }
      });

      (component as any).showMappingPopover('Event_Message', 'valid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping');

      const checkbox = popover?.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy(); // Carte de déclencheur présente

      document.body.removeChild(anchor);
    });

    it('devrait ouvrir popover avec carte de déclencheur pour intermediate timer event', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Event_Timer'], targetActivityIds: ['Event_Timer_Target'], updateEventTrigger: false }
      ];

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:intermediateCatchEvent id="Event_Timer" name="Wait 1 Hour">
      <bpmn:timerEventDefinition>
        <bpmn:timeDuration>PT1H</bpmn:timeDuration>
      </bpmn:timerEventDefinition>
    </bpmn:intermediateCatchEvent>
  </bpmn:process>
</bpmn:definitions>`;

      component.xml = xml;

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Event_Timer', migrationStatus: 'valid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Event_Timer',
        type: 'bpmn:IntermediateCatchEvent',
        businessObject: { name: 'Wait 1 Hour' }
      });

      (component as any).showMappingPopover('Event_Timer', 'valid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping');

      const checkbox = popover?.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy(); // Carte de déclencheur présente

      document.body.removeChild(anchor);
    });

    it('devrait ouvrir popover avec carte de déclencheur pour intermediate signal event', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Event_Signal'], targetActivityIds: ['Event_Signal_Target'], updateEventTrigger: false }
      ];

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:intermediateCatchEvent id="Event_Signal" name="Wait for Signal">
      <bpmn:signalEventDefinition signalRef="Signal_456" />
    </bpmn:intermediateCatchEvent>
  </bpmn:process>
  <bpmn:signal id="Signal_456" name="MySignal" />
</bpmn:definitions>`;

      component.xml = xml;

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Event_Signal', migrationStatus: 'valid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Event_Signal',
        type: 'bpmn:IntermediateCatchEvent',
        businessObject: { name: 'Wait for Signal' }
      });

      (component as any).showMappingPopover('Event_Signal', 'valid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping');

      const checkbox = popover?.querySelector('input[type="checkbox"]');
      expect(checkbox).toBeTruthy(); // Carte de déclencheur présente

      document.body.removeChild(anchor);
    });
  });

  describe('ACTUEL: Mapping en erreur', () => {
    it('devrait ouvrir popover d\'erreur', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Task_Error'], targetActivityIds: ['Task_Error_Target'], updateEventTrigger: false }
      ];

      component.migrationReport = {
        instructionReports: [
          {
            instruction: { sourceActivityIds: ['Task_Error'], targetActivityIds: ['Task_Error_Target'], updateEventTrigger: false },
            failures: ['Cannot migrate task due to incompatible type']
          }
        ]
      };

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Task_Error', migrationStatus: 'invalid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Task_Error',
        type: 'bpmn:Task',
        businessObject: { name: 'Error Task' }
      });

      (component as any).showMappingPopover('Task_Error', 'invalid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping Error');
      expect(popover?.textContent).toContain('Cannot migrate task due to incompatible type');

      const removeBtn = popover?.querySelector('.bpmn-mapping-popover__remove-btn');
      expect(removeBtn).toBeTruthy();

      document.body.removeChild(anchor);
    });
  });

  describe('ACTUEL: Mapping avec parent multi-instance en erreur (Variant C)', () => {
    it('devrait ouvrir popover avec note de dépendance', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Sub_MI_Parent_Source'], targetActivityIds: ['Sub_MI_Parent_Target'], updateEventTrigger: false },
        { sourceActivityIds: ['Task_In_Sub_Source'], targetActivityIds: ['Task_In_Sub_Target'], updateEventTrigger: false }
      ];

      component.targetMultiInstanceDependencies = new Map([
        ['Task_In_Sub_Target', {
          parentActivityId: 'Sub_MI_Parent_Target',
          parentSourceActivityId: 'Sub_MI_Parent_Source',
          parentHasError: true,
          parentName: 'Sequential subprocess'
        }]
      ]);

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Task_In_Sub_Source', migrationStatus: 'valid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Task_In_Sub_Source',
        type: 'bpmn:Task',
        businessObject: { name: 'Task in subprocess' }
      });

      (component as any).showMappingPopover('Task_In_Sub_Source', 'valid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping');
      expect(popover?.textContent).toContain('Parent in error');
      expect(popover?.textContent).toContain('Linked to');

      document.body.removeChild(anchor);
    });
  });

  describe('ACTUEL: Event-based gateway EN ERREUR', () => {
    it('devrait ouvrir popover d\'erreur même pour event-based gateway', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Gateway_EventBased'], targetActivityIds: ['Task_Wrong_Target'], updateEventTrigger: false }
      ];

      component.migrationReport = {
        instructionReports: [
          {
            instruction: { sourceActivityIds: ['Gateway_EventBased'], targetActivityIds: ['Task_Wrong_Target'], updateEventTrigger: false },
            failures: ['Cannot migrate gateway to incompatible type']
          }
        ]
      };

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Gateway_EventBased', migrationStatus: 'invalid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Gateway_EventBased',
        type: 'bpmn:EventBasedGateway',
        businessObject: { name: 'Wait for Event' }
      });

      (component as any).showMappingPopover('Gateway_EventBased', 'invalid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping Error');
      expect(popover?.textContent).toContain('Cannot migrate gateway to incompatible type');

      document.body.removeChild(anchor);
    });
  });

  describe('Event-based gateway valide', () => {
    it('le clic sur le badge vert n\'ouvre pas de popover vide et sélectionne la flèche', () => {
      component.xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:eventBasedGateway id="Gateway_EventBased" name="Wait for Event" />
  </bpmn:process>
</bpmn:definitions>`;

      const { popover, selected } = clickValidBadge('Gateway_EventBased', {
        id: 'Gateway_EventBased',
        type: 'bpmn:EventBasedGateway',
        businessObject: { name: 'Wait for Event' }
      });

      expect(popover).toBeNull();
      expect(selected).toHaveBeenCalledWith('Gateway_EventBased');
    });
  });

  describe('Intermediate throw event valide (pas de déclencheur à mettre à jour)', () => {
    const throwXml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:message id="Message_1" name="notify" />
  <bpmn:process id="Process_Source">
    <bpmn:intermediateThrowEvent id="Throw_Message" name="Notify">
      <bpmn:messageEventDefinition messageRef="Message_1" />
    </bpmn:intermediateThrowEvent>
    <bpmn:intermediateThrowEvent id="Throw_None" name="Milestone" />
  </bpmn:process>
</bpmn:definitions>`;

    it.each([
      ['Throw_Message', 'Notify'],
      ['Throw_None', 'Milestone']
    ])('%s : le clic sur le badge vert n\'ouvre pas de popover vide et sélectionne la flèche', (id, name) => {
      component.xml = throwXml;

      const { popover, selected } = clickValidBadge(id, {
        id,
        type: 'bpmn:IntermediateThrowEvent',
        businessObject: { name }
      });

      expect(popover).toBeNull();
      expect(selected).toHaveBeenCalledWith(id);
    });

    it('un intermediate catch event valide ouvre toujours son popover avec la case', () => {
      component.xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:message id="Message_1" name="reply" />
  <bpmn:process id="Process_Source">
    <bpmn:intermediateCatchEvent id="Catch_Message" name="Wait">
      <bpmn:messageEventDefinition messageRef="Message_1" />
    </bpmn:intermediateCatchEvent>
  </bpmn:process>
</bpmn:definitions>`;

      const { popover } = clickValidBadge('Catch_Message', {
        id: 'Catch_Message',
        type: 'bpmn:IntermediateCatchEvent',
        businessObject: { name: 'Wait' }
      });

      expect(popover).not.toBeNull();
      expect(popover?.querySelector('input[type="checkbox"]')).not.toBeNull();
    });

    it('un intermediate throw event en erreur ouvre toujours le popover d\'erreur', () => {
      component.xml = throwXml;
      component.editableInstructions = [
        { sourceActivityIds: ['Throw_Message'], targetActivityIds: ['Task_Wrong'], updateEventTrigger: false }
      ];
      component.migrationReport = {
        instructionReports: [{
          instruction: { sourceActivityIds: ['Throw_Message'], targetActivityIds: ['Task_Wrong'], updateEventTrigger: false },
          failures: ['Activities have incompatible types']
        }]
      };
      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Throw_Message', type: 'bpmn:IntermediateThrowEvent', businessObject: { name: 'Notify' }
      });

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      (component as any).onMigrationBadgeClick({ activityId: 'Throw_Message', migrationStatus: 'invalid' }, anchor);
      document.body.removeChild(anchor);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover?.textContent).toContain('Activities have incompatible types');
    });
  });

  describe('NOUVEAU COMPORTEMENT APRÈS CORRECTION', () => {
    it('NE devrait PAS ouvrir de popover pour event-based gateway valide', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Gateway_EventBased'], targetActivityIds: ['Gateway_EventBased_Target'], updateEventTrigger: false }
      ];

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:eventBasedGateway id="Gateway_EventBased" name="Wait for Event" />
  </bpmn:process>
</bpmn:definitions>`;

      component.xml = xml;

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Gateway_EventBased', migrationStatus: 'valid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Gateway_EventBased',
        type: 'bpmn:EventBasedGateway',
        businessObject: { name: 'Wait for Event' }
      });

      // Test via shouldShowValidPopover (le vrai flow)
      const shouldShow = (component as any).shouldShowValidPopover('Gateway_EventBased');
      expect(shouldShow).toBe(false);

      // Si on force l'appel à showMappingPopover, ça ouvre quand même
      // mais shouldShowValidPopover empêche l'appel dans le click handler
      document.body.removeChild(anchor);
    });

    it('devrait QUAND MÊME ouvrir le popover si event-based gateway a une erreur', () => {
      component.editableInstructions = [
        { sourceActivityIds: ['Gateway_EventBased'], targetActivityIds: ['Task_Wrong_Target'], updateEventTrigger: false }
      ];

      component.migrationReport = {
        instructionReports: [
          {
            instruction: { sourceActivityIds: ['Gateway_EventBased'], targetActivityIds: ['Task_Wrong_Target'], updateEventTrigger: false },
            failures: ['Cannot migrate gateway to incompatible type']
          }
        ]
      };

      const anchor = document.createElement('button');
      document.body.appendChild(anchor);
      const badge = { activityId: 'Gateway_EventBased', migrationStatus: 'invalid' as const };

      vi.spyOn(component as any, 'getElement').mockReturnValue({
        id: 'Gateway_EventBased',
        type: 'bpmn:EventBasedGateway',
        businessObject: { name: 'Wait for Event' }
      });

      // Pour invalid, le popover s'ouvre toujours (ligne 632: badge.migrationStatus === 'invalid')
      (component as any).showMappingPopover('Gateway_EventBased', 'invalid', anchor, badge);

      const popover = document.querySelector('.bpmn-mapping-popover');
      expect(popover).toBeTruthy();
      expect(popover?.textContent).toContain('Mapping Error');
      expect(popover?.textContent).toContain('Cannot migrate gateway to incompatible type');

      document.body.removeChild(anchor);
    });
  });
});
