import 'zone.js';
import 'zone.js/testing';
import { vi, describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { BpmnViewerComponent } from './bpmn-viewer';
import { TestBed } from '@angular/core/testing';
import { initTestEnvironment } from '../../testing/test-utils';

// Mock bpmn-js to avoid browser-API crashes
vi.mock('bpmn-js/lib/NavigatedViewer', () => {
  function MockNavigatedViewer(this: any) {
    const noop = vi.fn();
    this.get = vi.fn((service: string) => {
      if (service === 'elementRegistry') {
        return {
          get: (id: string) => {
            if (id === 'Task_In_Sub_Source') {
              return { id: 'Task_In_Sub_Source', type: 'bpmn:Task', businessObject: { name: 'Task in subprocess' } };
            }
            if (id === 'Sub_MI_Parent_Source') {
              return { id: 'Sub_MI_Parent_Source', type: 'bpmn:SubProcess', businessObject: { name: 'Parallel subprocess' } };
            }
            if (id === 'Task_Regular') {
              return { id: 'Task_Regular', type: 'bpmn:Task', businessObject: { name: 'Regular Task' } };
            }
            return null;
          },
          getAll: () => [],
          forEach: (fn: any) => {}
        };
      }
      if (service === 'overlays') {
        return {
          add: vi.fn((elementId: string, config: any) => {
            const html = config.html;
            if (html && typeof html === 'object' && html.tagName === 'BUTTON') {
              document.body.appendChild(html);
            }
            return `overlay-${elementId}`;
          }),
          remove: vi.fn(),
          clear: vi.fn()
        };
      }
      if (service === 'canvas') {
        return {
          zoom: vi.fn(() => 1),
          viewbox: vi.fn(() => ({ x: 0, y: 0, width: 1000, height: 1000 })),
          addMarker: vi.fn(),
          removeMarker: vi.fn(),
          getRootElement: vi.fn(() => ({ id: 'root' }))
        };
      }
      if (service === 'eventBus') {
        return { on: noop, off: noop, fire: noop };
      }
      return {};
    });
    this.on = noop;
    this.off = noop;
    this.destroy = noop;
    this.importXML = vi.fn().mockResolvedValue({});
  }
  return { default: MockNavigatedViewer };
});

describe('BpmnViewerComponent — Variant C Click', () => {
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
  });

  afterEach(() => {
    document.querySelectorAll('.bpmn-mapping-popover').forEach(el => el.remove());
    document.querySelectorAll('.bpmn-badge-migration').forEach(el => el.remove());
  });

  it('should open popover with "Parent in error" badge when clicking green icon on activity with parent error dependency', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:subProcess id="Sub_MI_Parent_Source" name="Parallel subprocess">
      <multiInstanceLoopCharacteristics />
      <bpmn:task id="Task_In_Sub_Source" name="Task in subprocess"/>
    </bpmn:subProcess>
  </bpmn:process>
</bpmn:definitions>`;

    component.xml = xml;
    component.isSourceViewer = true;
    component.activityBadges = [
      { activityId: 'Task_In_Sub_Source', migrationStatus: 'valid' },
      { activityId: 'Sub_MI_Parent_Source', migrationStatus: 'invalid' }
    ];

    component.editableInstructions = [
      { sourceActivityIds: ['Sub_MI_Parent_Source'], targetActivityIds: ['Sub_MI_Parent_Target'], updateEventTrigger: false },
      { sourceActivityIds: ['Task_In_Sub_Source'], targetActivityIds: ['Task_In_Sub_Target'], updateEventTrigger: false }
    ];

    component.migrationReport = {
      instructionReports: [
        {
          instruction: { sourceActivityIds: ['Sub_MI_Parent_Source'], targetActivityIds: ['Sub_MI_Parent_Target'], updateEventTrigger: false },
          failures: ['Incompatible multi-instance type']
        }
      ]
    };

    component.targetMultiInstanceDependencies = new Map([
      ['Task_In_Sub_Target', {
        parentActivityId: 'Sub_MI_Parent_Target',
        parentSourceActivityId: 'Sub_MI_Parent_Source',
        parentHasError: true,
        parentName: 'Sequential subprocess'
      }]
    ]);

    await component.ngAfterViewInit();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Manually trigger updateBadges since mock doesn't do full import
    (component as any).updateBadges();
    await new Promise(resolve => setTimeout(resolve, 50));

    const greenIcon = document.querySelector<HTMLButtonElement>('.bpmn-badge-migration--valid');
    expect(greenIcon).toBeTruthy();

    greenIcon!.click();
    await new Promise(resolve => setTimeout(resolve, 50));

    const popover = document.querySelector('.bpmn-mapping-popover');
    expect(popover).toBeTruthy();

    const badge = popover?.querySelector('.bpmn-mapping-popover__title-badge--warning');
    expect(badge).toBeTruthy();
    expect(badge?.textContent).toContain('Parent in error');

    const linkedLine = popover?.querySelector('.bpmn-mapping-popover__linked-parent');
    expect(linkedLine).toBeTruthy();
    expect(linkedLine?.textContent).toContain('Linked to');
  });

  it('should NOT open popover when clicking green icon on activity without dependency or event type', async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">
  <bpmn:process id="Process_Source">
    <bpmn:task id="Task_Regular" name="Regular Task"/>
  </bpmn:process>
</bpmn:definitions>`;

    component.xml = xml;
    component.isSourceViewer = true;
    component.activityBadges = [
      { activityId: 'Task_Regular', migrationStatus: 'valid' }
    ];

    component.editableInstructions = [
      { sourceActivityIds: ['Task_Regular'], targetActivityIds: ['Task_Regular_Target'], updateEventTrigger: false }
    ];

    component.migrationReport = {
      instructionReports: []
    };

    component.targetMultiInstanceDependencies = new Map();

    await component.ngAfterViewInit();
    await new Promise(resolve => setTimeout(resolve, 100));

    // Manually trigger updateBadges since mock doesn't do full import
    (component as any).updateBadges();
    await new Promise(resolve => setTimeout(resolve, 50));

    const greenIcon = document.querySelector<HTMLButtonElement>('.bpmn-badge-migration--valid');
    expect(greenIcon).toBeTruthy();

    greenIcon!.click();
    await new Promise(resolve => setTimeout(resolve, 50));

    const popover = document.querySelector('.bpmn-mapping-popover');
    expect(popover).toBeNull();
  });
});
