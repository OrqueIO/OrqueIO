import 'zone.js';
import 'zone.js/testing';
import { vi, describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { BpmnViewerComponent } from './bpmn-viewer';
import { initTestEnvironment } from '../../testing/test-utils';
import { TranslateService } from '../../i18n/translate.service';
import { readFileSync } from 'fs';
import { join } from 'path';

// bpmn-js needs browser SVG APIs that jsdom lacks: same mock as bpmn-viewer.spec.ts
vi.mock('bpmn-js/lib/NavigatedViewer', () => {
  function MockNavigatedViewer(this: any) {
    const noop = vi.fn();
    const eventBus = { on: noop, off: noop };
    const canvas = {
      resized: noop, zoom: noop, addMarker: vi.fn(), removeMarker: vi.fn(),
      viewbox: vi.fn().mockReturnValue({ inner: { x: 0, y: 0, width: 800, height: 600 } }),
      setRootElement: noop,
    };
    const elementRegistry = {
      forEach: vi.fn(),
      get: vi.fn((id: string) => ({ id, type: 'bpmn:ReceiveTask', businessObject: { id } })),
      getAll: vi.fn().mockReturnValue([]),
    };
    let next = 0;
    const overlays = { add: vi.fn(() => `ov-${next++}`), remove: noop, clear: noop };
    this.get = vi.fn().mockImplementation((module: string) => {
      if (module === 'eventBus') return eventBus;
      if (module === 'canvas') return canvas;
      if (module === 'elementRegistry') return elementRegistry;
      if (module === 'overlays') return overlays;
      if (module === 'zoomScroll') return { zoom: noop };
      return null;
    });
    this.importXML = vi.fn().mockResolvedValue({ warnings: [] });
    this.destroy = noop;
  }
  return { default: MockNavigatedViewer };
});

const REASON = 'No running instance of this process to correlate.';

describe('BpmnViewerComponent — disabled correlate envelopes (setCorrelateOverlaysDisabled)', () => {
  beforeAll(() => initTestEnvironment());

  let fixture: ComponentFixture<BpmnViewerComponent>;
  let component: BpmnViewerComponent;
  let buttons: HTMLButtonElement[];
  let onClick: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [BpmnViewerComponent] }).compileComponents();
    vi.spyOn(TestBed.inject(TranslateService), 'instant').mockImplementation(
      (key: string, params?: any) => key === 'common.viewer.correlateMessage' ? `Correlate message: ${params.name}` : key);
    fixture = TestBed.createComponent(BpmnViewerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    buttons = [];
    (component as any).viewer.get('overlays').add.mockImplementation((_id: string, config: any) => {
      buttons.push(config.html);
      return `ov-${buttons.length}`;
    });
    onClick = vi.fn();
  });

  function add(names: [string, string][] = [['Receive_1', 'invoiceReceived']], labelFor?: (n: string) => string): HTMLButtonElement[] {
    const start = buttons.length;
    component.addCorrelateOverlays(new Map(names), onClick, labelFor);
    return buttons.slice(start);
  }

  async function click(btn: HTMLButtonElement): Promise<void> {
    btn.click();
    await fixture.whenStable();
  }

  it('by default (instance view, never disabled): enabled, label as tooltip, the click calls back', async () => {
    const [btn] = add();
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    expect(btn.title).toBe('Correlate message: invoiceReceived');
    await click(btn);
    expect(onClick).toHaveBeenCalledWith('invoiceReceived', 'Receive_1');
  });

  it('disabled: disabled style, the reason as tooltip, accessible name kept, the click does nothing', async () => {
    const [btn] = add();
    component.setCorrelateOverlaysDisabled(REASON);
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(true);
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.title).toBe(REASON);
    expect(btn.getAttribute('aria-label')).toBe('Correlate message: invoiceReceived');
    await click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('also applies to the envelopes added after the call (a diagram rendered later)', async () => {
    component.setCorrelateOverlaysDisabled(REASON);
    const added = add([['Receive_1', 'a'], ['Catch_1', 'b']]);
    for (const btn of added) {
      expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(true);
      expect(btn.title).toBe(REASON);
      await click(btn);
    }
    expect(onClick).not.toHaveBeenCalled();
  });

  it('enabled again (null): label back, no disabled state, the click calls back', async () => {
    const [btn] = add();
    component.setCorrelateOverlaysDisabled('Checking…');
    component.setCorrelateOverlaysDisabled(null);
    expect(btn.classList.contains('bpmn-correlate-overlay--disabled')).toBe(false);
    expect(btn.getAttribute('aria-disabled')).toBeNull();
    expect(btn.title).toBe('Correlate message: invoiceReceived');
    await click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a custom label (labelFor) comes back too', () => {
    const [btn] = add([['Call_1', 'x']], name => `Open the called instance waiting for ${name}`);
    component.setCorrelateOverlaysDisabled(REASON);
    component.setCorrelateOverlaysDisabled(null);
    expect(btn.title).toBe('Open the called instance waiting for x');
  });

  it('CSS: a shown disabled envelope has the opacity of the disabled toolbar button', () => {
    const viewerCss = readFileSync(join(__dirname, 'bpmn-viewer.css'), 'utf-8');
    const toolbarCss = readFileSync(join(__dirname, '../../components/cockpit/cockpit-processes/process-list/process-list.css'), 'utf-8');
    const opacityOf = (css: string, selector: string) => {
      const start = css.indexOf(`${selector} {`);
      expect(start, selector).toBeGreaterThanOrEqual(0);
      return css.slice(start, css.indexOf('}', start)).match(/opacity:\s*([\d.]+)/)?.[1];
    };
    const buttonOpacity = opacityOf(toolbarCss, '.pl-toolbar-btn:disabled');
    expect(buttonOpacity).toBe('0.4');
    expect(opacityOf(viewerCss, '.bpmn-correlate-overlay--disabled:not(.bpmn-correlate-overlay--hidden)')).toBe(buttonOpacity);
    // a keyboard focus does not make it look enabled
    expect(viewerCss).toMatch(/\.bpmn-correlate-overlay--disabled:focus-visible \{\s*opacity: 0\.4 !important;/);
  });
});
