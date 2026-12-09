import {
  Component,
  Input,
  Output,
  EventEmitter,
  ElementRef,
  OnChanges,
  OnDestroy,
  SimpleChanges,
  ViewChild,
  AfterViewInit,
  HostListener,
  ChangeDetectorRef,
  ViewEncapsulation,
  inject,
  NgZone
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faArrowUp } from '@fortawesome/free-solid-svg-icons';
import { parseInstructionReports } from '../../services/migration-validation.utils';
import { getEventTriggerState } from '../event-trigger-rules';

export const EXPAND_DIAGRAM_STATE_KEY = 'expandDiagram' as const;

export interface ParentBreadcrumb {
  link: any[];
  queryParams?: Record<string, string> | null;
  label: string;
  currentLabel: string;
}

import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer';
import { TranslatePipe } from '../../i18n/translate.pipe';
import { TranslateService } from '../../i18n/translate.service';

import { llmTaskRendererModule } from './llm-task-renderer';

export interface ActivityBadge {
  activityId: string;
  instances?: number;
  incidents?: number;
  migrationStatus?: 'valid' | 'invalid' | 'unmapped';
  tooltip?: string;
}

export interface BpmnElement {
  id: string;
  type: string;
  name?: string;
  isInEventSubprocessScope?: boolean;
  isInMultiInstanceScope?: boolean;
}

export interface BpmnElementHoverEvent {
  side: 'source' | 'target';
  element: BpmnElement | null;
}

export interface CallActivityClickEvent {
  callActivityId: string;
  calledElement: string | null;
}

@Component({
  selector: 'app-bpmn-viewer',
  standalone: true,
  imports: [CommonModule, RouterModule, FontAwesomeModule, TranslatePipe],
  templateUrl: './bpmn-viewer.html',
  styleUrls: ['./bpmn-viewer.css'],
  encapsulation: ViewEncapsulation.None
})
export class BpmnViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  private cdr = inject(ChangeDetectorRef);
  private ngZone = inject(NgZone);
  private translate = inject(TranslateService);

  @ViewChild('canvas', { static: true }) private canvasRef!: ElementRef<HTMLDivElement>;

  @Input() xml: string | null = null;
  @Input() highlightedActivities: string[] = [];
  @Input() runningActivities: string[] = [];
  @Input() activityBadges: ActivityBadge[] = [];
  @Input() selectedActivity: string | null = null;
  @Input() showExpandButton = false;
  @Input() isExpanded = false;
  @Input() showFocusButton = false;
  @Input() focusElementId: string | null | undefined = null;
  @Input() showResetButton = false;
  @Input() enableCallActivityNavigation = false;
  @Input() callActivityIdsWithInstances: Set<string> = new Set();
  @Input() parentBreadcrumb: ParentBreadcrumb | null = null;

  @Input() enableMappingButtons = false;
  @Input() mappedActivityIds: Set<string> = new Set();
  @Input() mappingMode = false;
  @Input() highlightTargets = false;
  @Input() migrationReport: any = null;
  @Input() editableInstructions: any[] = [];
  @Input() isSourceViewer = false;
  @Input() targetElementNames: Map<string, string> = new Map();
  @Input() targetMultiInstanceDependencies: Map<string, { parentActivityId: string; parentSourceActivityId: string; parentHasError: boolean; parentName: string }> = new Map();
  @Input() hoveredMappingSourceId: string | null = null;
  @Input() hoveredRemoveButtonActivityIds: Set<string> = new Set();

  get expandState(): Record<string, boolean> {
    return { [EXPAND_DIAGRAM_STATE_KEY]: this.isExpanded };
  }

  @Output() elementClick = new EventEmitter<BpmnElement>();
  @Output() elementHover = new EventEmitter<BpmnElementHoverEvent | BpmnElement | null>();
  @Output() viewerReady = new EventEmitter<void>();

  @Output() createMapping = new EventEmitter<string>();
  @Output() deleteMapping = new EventEmitter<string>();
  @Output() selectMappedActivity = new EventEmitter<string>();
  @Output() selectTarget = new EventEmitter<string>();
  @Output() backgroundClick = new EventEmitter<void>();
  @Output() error = new EventEmitter<Error>();
  @Output() expandToggle = new EventEmitter<void>();
  @Output() focusClick = new EventEmitter<void>();
  @Output() callActivityClick = new EventEmitter<CallActivityClickEvent>();
  @Output() navigationChange = new EventEmitter<{ path: string[]; depth: number; breadcrumb: string[] }>();
  @Output() updateEventTriggerChange = new EventEmitter<{ sourceActivityId: string; value: boolean }>();

  private viewer: any = null;
  private overlays: any = null;
  private isViewerReady = false;

  getViewerInstance(): any {
    return this.viewer;
  }
  private badgeOverlayIds: Map<string, string[]> = new Map();
  private callActivityOverlayIds: string[] = [];
  private callActivityErrorOverlayIds: string[] = [];
  private correlateOverlayIds: string[] = [];
  // Reason shown by the disabled correlate envelopes, null when they are enabled
  private correlateOverlaysDisabledReason: string | null = null;
  private correlateOverlayData: Map<string, { btn: HTMLButtonElement; elementId: string; anchorId: string; hideTimer: ReturnType<typeof setTimeout> | null }> = new Map();
  private correlateHoverListeners: Array<() => void> = [];

  private mappingOverlayIds: string[] = [];
  private targetHighlightOverlayIds: string[] = [];

  private cachedXml: string | null = null;
  private cachedDocument: Document | null = null;

  private buttonContainers: Map<string, HTMLElement> = new Map();
  private hideTimeouts: Map<string, ReturnType<typeof setTimeout>> = new Map();

  private removeButtonOverlayIds: string[] = [];
  private removeButtonContainers: Map<string, HTMLElement> = new Map();
  private removeButtonHideTimeouts: Map<string, ReturnType<typeof setTimeout>> = new Map();
  private removeButtonHovered: Map<string, boolean> = new Map();

  private activePopover: HTMLElement | null = null;
  private popoverCleanup: (() => void) | null = null;
  private popoverViewboxListener: (() => void) | null = null;
  private currentXml: string | null = null;
  private needsZoomFit = false;
  private resizeTimeout: ReturnType<typeof setTimeout> | null = null;
  private activeRunningMarkers = new Set<string>();
  private activeHighlightMarkers = new Set<string>();
  private activeSelectionMarker: string | null = null;
  private subprocessStack: { id: string; name: string; element: any }[] = [];
  private currentRootElement: any = null;
  private initialRootElement: any = null;

  faArrowUp = faArrowUp;
  loading = true;
  subprocessBreadcrumb: string[] = [];
  private windowStart = 0;
  errorMessage: string | null = null;

  get visibleBreadcrumbItems(): Array<{ name: string; index: number | null; isEllipsis: boolean; isRightEllipsis?: boolean }> {
    const items = this.subprocessBreadcrumb;
    const n = items.length;
    if (n <= 5) {
      return items.map((name, i) => ({ name, index: i < n - 1 ? i : null, isEllipsis: false }));
    }
    const winEnd = Math.min(this.windowStart + 2, n - 2);
    const result: Array<{ name: string; index: number | null; isEllipsis: boolean; isRightEllipsis?: boolean }> = [
      { name: items[0], index: 0, isEllipsis: false },
    ];
    if (this.windowStart > 1) {
      result.push({ name: '…', index: null, isEllipsis: true });
    }
    for (let i = this.windowStart; i <= winEnd; i++) {
      result.push({ name: items[i], index: i, isEllipsis: false });
    }
    if (winEnd < n - 2) {
      result.push({ name: '…', index: null, isEllipsis: false, isRightEllipsis: true });
    }
    result.push({ name: items[n - 1], index: null, isEllipsis: false });
    return result;
  }

  @HostListener('window:resize')
  onWindowResize(): void {
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }
    this.resizeTimeout = setTimeout(() => {
      this.resize();
    }, 200);
  }


  ngAfterViewInit(): void {
    this.initViewer();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['xml'] && this.xml && this.isViewerReady) {
      if (this.xml !== this.currentXml) {
        this.loadDiagram();
      }
    }
    if (changes['highlightedActivities'] && this.isViewerReady && this.currentXml) {
      this.updateHighlights();
    }
    if (changes['runningActivities'] && this.isViewerReady && this.currentXml) {
      this.updateRunningMarkers();
    }
    if (changes['activityBadges'] && this.isViewerReady && this.currentXml) {
      this.updateBadges();
    }
    if (changes['selectedActivity'] && this.isViewerReady && this.currentXml) {
      this.updateSelection();
    }
    if (changes['enableCallActivityNavigation'] && this.isViewerReady && this.currentXml) {
      if (this.enableCallActivityNavigation) {
        this.addCallActivityOverlays();
      } else {
        this.clearCallActivityOverlays();
      }
    }
    if (changes['callActivityIdsWithInstances'] && this.isViewerReady && this.currentXml && this.enableCallActivityNavigation) {
      this.addCallActivityOverlays();
    }
    if ((changes['enableMappingButtons'] || changes['mappedActivityIds']) && this.isViewerReady && this.currentXml) {
      this.updateMappingButtons();
      this.updateRemoveButtons();
    }
    if ((changes['mappingMode'] || changes['highlightTargets']) && this.isViewerReady && this.currentXml) {
      this.updateTargetHighlights();
    }
    if ((changes['hoveredMappingSourceId'] || changes['hoveredRemoveButtonActivityIds']) && this.isViewerReady && this.currentXml) {
      this.updateRemoveButtonsVisibility();
    }
  }

  ngOnDestroy(): void {
    if (this.resizeTimeout) {
      clearTimeout(this.resizeTimeout);
    }
    this.closeMappingPopover();
    this.destroyViewer();
  }

  private initViewer(): void {
    if (this.viewer) {
      return;
    }

    this.viewer = new NavigatedViewer({
      container: this.canvasRef.nativeElement,
      keyboard: { bindTo: document },
      additionalModules: [llmTaskRendererModule]
    });

    this.overlays = this.viewer.get('overlays');

    const eventBus = this.viewer.get('eventBus');

    eventBus.on('import.done', () => {
      const canvas = this.viewer!.get('canvas');
      this.initialRootElement = canvas.getRootElement();

      this.updateHighlights();
      this.updateRunningMarkers();
      this.updateBadges();
      this.updateSelection();
      if (this.enableCallActivityNavigation) {
        this.addCallActivityOverlays();
      }
      if (this.enableMappingButtons) {
        this.updateMappingButtons();
        this.updateRemoveButtons();
      }
      if (this.highlightTargets) {
        this.updateTargetHighlights();
      }
      this.styleCollapsedSubprocessOverlays();
    });

    eventBus.on('element.click', (event: any) => {
      const element = event.element;
      if (element && element.id && element.type !== 'bpmn:Process') {
        this.elementClick.emit({
          id: element.id,
          type: element.type,
          name: element.businessObject?.name,
          isInEventSubprocessScope: this.checkEventSubprocessScope(element),
          isInMultiInstanceScope: this.checkMultiInstanceScope(element)
        });
      } else if (element && element.type === 'bpmn:Process') {
        this.backgroundClick.emit();
      }
    });

    eventBus.on('element.hover', (event: any) => {
      const element = event.element;
      if (element && element.id && element.type !== 'bpmn:Process') {
        const bpmnElement: BpmnElement = {
          id: element.id,
          type: element.type,
          name: element.businessObject?.name
        };

        const inMigrationContext = this.enableMappingButtons;

        if (inMigrationContext) {
          this.elementHover.emit({
            side: this.isSourceViewer ? 'source' : 'target',
            element: bpmnElement
          });
        } else {
          this.elementHover.emit(bpmnElement);
        }
      }
    });

    eventBus.on('element.out', () => {
      const inMigrationContext = this.enableMappingButtons;

      if (inMigrationContext) {
        this.elementHover.emit({
          side: this.isSourceViewer ? 'source' : 'target',
          element: null
        });
      } else {
        this.elementHover.emit(null);
      }
    });

    eventBus.on('root.set', (event: any) => {
      this.updateSubprocessStack(event.element);
      this.needsZoomFit = true;
      this.scheduleFitToViewport();
    });

    this.isViewerReady = true;

    if (this.xml) {
      this.loadDiagram();
    }
  }

  private isContainerVisible(): boolean {
    const container = this.canvasRef?.nativeElement;
    if (!container) return false;
    const rect = container.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  private scheduleFitToViewport(retryCount = 0): void {
    const maxRetries = 5;
    const retryDelay = 100; // ms

    requestAnimationFrame(() => {
      if (!this.viewer || !this.needsZoomFit) return;

      if (this.isContainerVisible()) {
        try {
          const canvas = this.viewer.get('canvas');
          canvas.resized();
          this.safeZoomFit(canvas);
          this.needsZoomFit = false;
        } catch (e) {
          if (retryCount < maxRetries) {
            setTimeout(() => {
              this.scheduleFitToViewport(retryCount + 1);
            }, retryDelay);
          }
        }
      } else if (retryCount < maxRetries) {
        setTimeout(() => {
          this.scheduleFitToViewport(retryCount + 1);
        }, retryDelay);
      }
    });
  }

  private async loadDiagram(): Promise<void> {
    if (!this.viewer || !this.xml) {
      return;
    }

    if (this.xml === this.currentXml) {
      return;
    }

    this.loading = true;
    this.errorMessage = null;
    this.subprocessStack = [];
    this.currentRootElement = null;
    this.initialRootElement = null;
    this.subprocessBreadcrumb = [];
    this.windowStart = 0;
    this.activeRunningMarkers.clear();
    this.activeHighlightMarkers.clear();
    this.activeSelectionMarker = null;
    this.cdr.detectChanges();

    try {
      const result = await this.viewer.importXML(this.xml);

      this.currentXml = this.xml;

      if (result.warnings && result.warnings.length > 0) {
        console.warn('BPMN import warnings:', result.warnings);
      }

      this.needsZoomFit = true;
      this.scheduleFitToViewport();

      this.loading = false;
      this.cdr.detectChanges();
      this.viewerReady.emit();

    } catch (err: any) {
      this.loading = false;
      this.currentXml = null;
      this.errorMessage = err.message || this.translate.instant('common.viewer.loadBpmnError');
      this.cdr.detectChanges();
      this.error.emit(err);
      console.error('BPMN import error:', err);
    }
  }

  private updateHighlights(): void {
    if (!this.viewer) return;
    if (this.activeHighlightMarkers.size === 0 && this.highlightedActivities.length === 0) return;

    const canvas = this.viewer.get('canvas');
    const elementRegistry = this.viewer.get('elementRegistry');

    this.activeHighlightMarkers.forEach(id => {
      try { canvas.removeMarker(id, 'highlight'); } catch (_) {}
    });
    this.activeHighlightMarkers.clear();

    this.highlightedActivities.forEach(activityId => {
      const element = elementRegistry.get(activityId);
      if (element) {
        canvas.addMarker(activityId, 'highlight');
        this.activeHighlightMarkers.add(activityId);
      }
    });
  }

  private updateRunningMarkers(): void {
    if (!this.viewer) return;
    if (this.activeRunningMarkers.size === 0 && this.runningActivities.length === 0) return;

    const canvas = this.viewer.get('canvas');
    const elementRegistry = this.viewer.get('elementRegistry');

    this.activeRunningMarkers.forEach(id => {
      try { canvas.removeMarker(id, 'running'); } catch (_) {}
    });
    this.activeRunningMarkers.clear();

    this.runningActivities.forEach(activityId => {
      const element = elementRegistry.get(activityId);
      if (element) {
        canvas.addMarker(activityId, 'running');
        this.activeRunningMarkers.add(activityId);
      }
    });
  }

  private updateSelection(): void {
    if (!this.viewer) return;
    if (this.activeSelectionMarker === null && !this.selectedActivity) return;

    const canvas = this.viewer.get('canvas');
    const elementRegistry = this.viewer.get('elementRegistry');

    if (this.activeSelectionMarker !== null) {
      try { canvas.removeMarker(this.activeSelectionMarker, 'selected'); } catch (_) {}
      this.activeSelectionMarker = null;
    }

    if (this.selectedActivity) {
      const element = elementRegistry.get(this.selectedActivity);
      if (element) {
        canvas.addMarker(this.selectedActivity, 'selected');
        this.activeSelectionMarker = this.selectedActivity;
      }
    }
  }

  private clearBadgeOverlays(): void {
    this.badgeOverlayIds.forEach((ids) => {
      ids.forEach(id => {
        try {
          this.overlays?.remove(id);
        } catch (e) {
        }
      });
    });
    this.badgeOverlayIds.clear();
  }

  private clearCallActivityOverlays(): void {
    [...this.callActivityOverlayIds, ...this.callActivityErrorOverlayIds].forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.callActivityOverlayIds = [];
    this.callActivityErrorOverlayIds = [];
  }

  private clearMappingButtonOverlays(): void {
    this.mappingOverlayIds.forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.mappingOverlayIds = [];
    this.hideTimeouts.forEach(timeout => clearTimeout(timeout));
    this.hideTimeouts.clear();
    this.buttonContainers.clear();
    if (this.hoverListener) {
      const eventBus = this.viewer?.get('eventBus');
      eventBus?.off('element.hover', this.hoverListener);
      eventBus?.off('element.out', this.outListener!);
      this.hoverListener = null;
      this.outListener = null;
    }
  }

  private clearRemoveButtonOverlays(): void {
    this.removeButtonOverlayIds.forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.removeButtonOverlayIds = [];
    this.removeButtonHideTimeouts.forEach(timeout => clearTimeout(timeout));
    this.removeButtonHideTimeouts.clear();
    this.removeButtonContainers.clear();
    this.removeButtonHovered.clear();
  }

  private clearAllOverlays(): void {
    this.clearBadgeOverlays();
    this.clearCallActivityOverlays();
    this.clearCorrelateOverlays();
    this.clearMappingButtonOverlays();
    this.clearRemoveButtonOverlays();
  }

  private updateBadges(): void {
    if (!this.viewer || !this.overlays) return;

    this.clearBadgeOverlays();

    const elementRegistry = this.viewer.get('elementRegistry');

    this.activityBadges.forEach(badge => {
      const element = elementRegistry.get(badge.activityId);
      if (!element) return;

      const overlayIds: string[] = [];

      if (badge.instances && badge.instances > 0) {
        const instanceHtml = document.createElement('div');
        instanceHtml.className = 'bpmn-badge bpmn-badge-instances';
        instanceHtml.innerHTML = `<span>${badge.instances}</span>`;
        instanceHtml.title = this.translate.instant('common.viewer.badge.instances', { count: String(badge.instances) });

        try {
          const overlayId = this.overlays.add(badge.activityId, {
            position: { top: -12, left: -12 },
            html: instanceHtml
          });
          overlayIds.push(overlayId);
        } catch (e) {
          console.warn('Could not add instance badge', e);
        }
      }

      if (badge.incidents && badge.incidents > 0) {
        const incidentHtml = document.createElement('div');
        incidentHtml.className = 'bpmn-badge bpmn-badge-incidents';
        incidentHtml.innerHTML = `<span>${badge.incidents}</span>`;
        incidentHtml.title = this.translate.instant('common.viewer.badge.incidents', { count: String(badge.incidents) });

        try {
          const overlayId = this.overlays.add(badge.activityId, {
            position: { top: -12, right: -12 },
            html: incidentHtml
          });
          overlayIds.push(overlayId);
        } catch (e) {
          console.warn('Could not add incident badge', e);
        }
      }

      if (badge.migrationStatus) {
        const statusHtml = document.createElement('button');
        statusHtml.type = 'button';
        let iconSvg = '';
        let className = 'bpmn-badge bpmn-badge-migration';
        const isClickable = badge.migrationStatus === 'valid' || badge.migrationStatus === 'invalid';

        if (badge.migrationStatus === 'valid') {
          className += ' bpmn-badge-migration--valid';
          iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16"><path fill="white" d="M13.854 3.646a.5.5 0 0 1 0 .708l-7 7a.5.5 0 0 1-.708 0l-3.5-3.5a.5.5 0 1 1 .708-.708L6.5 10.293l6.646-6.647a.5.5 0 0 1 .708 0z"/></svg>';
        } else if (badge.migrationStatus === 'invalid') {
          className += ' bpmn-badge-migration--invalid';
          iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16"><path fill="white" d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg>';
        } else if (badge.migrationStatus === 'unmapped') {
          className += ' bpmn-badge-migration--unmapped';
          iconSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16"><path fill="white" d="M8 15A7 7 0 1 1 8 1a7 7 0 0 1 0 14zm0 1A8 8 0 1 0 8 0a8 8 0 0 0 0 16z"/><path fill="white" d="M7.002 11a1 1 0 1 1 2 0 1 1 0 0 1-2 0zM7.1 4.995a.905.905 0 1 1 1.8 0l-.35 3.507a.552.552 0 0 1-1.1 0L7.1 4.995z"/></svg>';
        }

        statusHtml.className = className;
        statusHtml.innerHTML = iconSvg;
        if (badge.tooltip) {
          statusHtml.title = badge.tooltip;
        }

        if (isClickable) {
          statusHtml.style.cursor = 'pointer';
          statusHtml.setAttribute('aria-label', badge.migrationStatus === 'valid' ? 'Select mapping arrow' : 'View mapping errors');

          statusHtml.addEventListener('click', (e) => {
            e.stopPropagation();
            this.ngZone.run(() => this.onMigrationBadgeClick(badge, statusHtml));
          });
        } else {
          statusHtml.disabled = true;
          statusHtml.style.cursor = 'default';
        }

        try {
          const overlayId = this.overlays.add(badge.activityId, {
            position: { top: -12, right: -12 },
            html: statusHtml
          });
          overlayIds.push(overlayId);
        } catch (e) {
          console.warn('Could not add migration status badge', e);
        }
      }

      if (overlayIds.length > 0) {
        this.badgeOverlayIds.set(badge.activityId, overlayIds);
      }
    });
  }

  private styleCollapsedSubprocessOverlays(): void {
    const container = this.canvasRef.nativeElement;
    const arrowSvg = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16"><path fill="white" fill-rule="evenodd" d="M4.81801948,3.50735931 L10.4996894,9.1896894 L10.5,4 L12,4 L12,12 L4,12 L4,10.5 L9.6896894,10.4996894 L3.75735931,4.56801948 C3.46446609,4.27512627 3.46446609,3.80025253 3.75735931,3.50735931 C4.05025253,3.21446609 4.52512627,3.21446609 4.81801948,3.50735931 Z"/></svg>';
    container.querySelectorAll<HTMLButtonElement>('.bjs-drilldown:not(.bpmn-call-activity-overlay)').forEach(btn => {
      btn.classList.add('bpmn-subprocess-drilldown');
      btn.innerHTML = arrowSvg;
    });
  }

  private addCallActivityOverlays(): void {
    if (!this.viewer || !this.overlays || !this.enableCallActivityNavigation) return;

    this.clearCallActivityOverlays();

    const elementRegistry = this.viewer.get('elementRegistry');

    elementRegistry.forEach((element: any) => {
      if (element.type !== 'bpmn:CallActivity') return;

      const hasInstances = this.callActivityIdsWithInstances.has(element.id);
      const calledElement: string | null = element.businessObject?.calledElement ?? null;

      if (!calledElement && !hasInstances) return;

      const isExpression = !hasInstances && calledElement !== null &&
        (calledElement.includes('${') || calledElement.includes('#{'));

      const btn = document.createElement('button');
      const svgIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16"><path fill="white" fill-rule="evenodd" d="M7.775 3.275a.75.75 0 001.06 1.06l1.25-1.25a2 2 0 112.83 2.83l-2.5 2.5a2 2 0 01-2.83 0 .75.75 0 00-1.06 1.06 3.5 3.5 0 004.95 0l2.5-2.5a3.5 3.5 0 00-4.95-4.95l-1.25 1.25zm-4.69 9.64a2 2 0 010-2.83l2.5-2.5a2 2 0 012.83 0 .75.75 0 001.06-1.06 3.5 3.5 0 00-4.95 0l-2.5 2.5a3.5 3.5 0 004.95 4.95l1.25-1.25a.75.75 0 00-1.06-1.06l-1.25 1.25a2 2 0 01-2.83 0z"/></svg>';
      btn.innerHTML = svgIcon;

      if (isExpression) {
        btn.className = 'bjs-drilldown bpmn-call-activity-overlay bpmn-call-activity-overlay--expression';
        btn.title = this.translate.instant('common.viewer.callActivity.dynamicExpression');
        btn.disabled = true;
      } else {
        btn.className = 'bjs-drilldown bpmn-call-activity-overlay';
        btn.title = this.translate.instant(hasInstances
          ? 'common.viewer.callActivity.showCalledInstances'
          : 'common.viewer.callActivity.goToCalledDefinition');
        btn.addEventListener('click', (e: Event) => {
          e.stopPropagation();
          this.callActivityClick.emit({ callActivityId: element.id, calledElement });
        });
      }

      try {
        const id = this.overlays.add(element.id, {
          position: { bottom: -7, right: -8 },
          html: btn
        });
        this.callActivityOverlayIds.push(id);
      } catch (e) {
        console.warn('Could not add Call Activity overlay to', element.id, e);
      }
    });
  }

  showCallActivityError(activityId: string, message: string): void {
    if (!this.overlays) return;

    const container = document.createElement('div');
    container.className = 'bpmn-call-activity-error';
    container.textContent = message;

    try {
      const overlayId = this.overlays.add(activityId, {
        position: { bottom: -38, left: 0 },
        html: container
      });
      this.callActivityErrorOverlayIds.push(overlayId);

      setTimeout(() => {
        try { this.overlays?.remove(overlayId); } catch (_) {}
        this.callActivityErrorOverlayIds = this.callActivityErrorOverlayIds.filter(id => id !== overlayId);
      }, 3000);
    } catch (e) {
      console.warn('Could not add error overlay to', activityId, e);
    }
  }
  private updateMappingButtons(): void {
    this.mappingOverlayIds.forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.mappingOverlayIds = [];

    this.hideTimeouts.forEach(timeout => clearTimeout(timeout));
    this.hideTimeouts.clear();
    this.buttonContainers.clear();

    if (this.hoverListener) {
      const eventBus = this.viewer?.get('eventBus');
      eventBus?.off('element.hover', this.hoverListener);
      eventBus?.off('element.out', this.outListener!);
      this.hoverListener = null;
      this.outListener = null;
    }

    if (!this.viewer || !this.overlays || !this.enableMappingButtons) return;

    if (!this.isSourceViewer) return;

    const elementRegistry = this.viewer.get('elementRegistry');
    const eventBus = this.viewer.get('eventBus');
    const allElements = elementRegistry.getAll();

    allElements.forEach((element: any) => {
      if (!element.businessObject || element.type === 'label') return;

      if (!element.parent) return;

      const isExcludedStartEvent = element.type === 'bpmn:StartEvent' && !this.isEventSubprocessStartEvent(element);
      if (isExcludedStartEvent ||
          element.type === 'bpmn:EndEvent' ||
          element.type === 'bpmn:SequenceFlow' ||
          element.type === 'bpmn:Process' ||
          element.type === 'bpmn:Participant' ||
          element.type === 'bpmn:Collaboration' ||
          element.type.includes('Annotation')) {
        return;
      }

      const isFlowNode = element.type && (
        element.type.includes('Task') ||
        element.type.includes('IntermediateCatchEvent') ||
        element.type.includes('IntermediateThrowEvent') ||
        element.type.includes('BoundaryEvent') ||
        element.type.includes('Gateway') ||
        element.type.includes('SubProcess') ||
        element.type.includes('CallActivity')
      );

      const isEventSubprocessStart = this.isEventSubprocessStartEvent(element);

      if (!isFlowNode && !isEventSubprocessStart) return;

      const isMapped = this.mappedActivityIds.has(element.id);

      if (isMapped) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bpmn-mapping-button bpmn-mapping-create';

      const arrowIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 448 512"><path fill="currentColor" d="M438.6 278.6c12.5-12.5 12.5-32.8 0-45.3l-160-160c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L338.8 224 32 224c-17.7 0-32 14.3-32 32s14.3 32 32 32l306.7 0L233.4 393.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0l160-160z"/></svg>';
      btn.innerHTML = arrowIcon;
      btn.setAttribute('aria-label', 'Map to target');
      btn.title = '';
      btn.style.cssText = 'width: 24px; height: 24px; background: white; color: #3b82f6; border: 1.5px solid #3b82f6; border-radius: 50%; cursor: pointer; pointer-events: auto; display: flex; align-items: center; justify-content: center; box-shadow: 0 2px 4px rgba(0,0,0,0.1); transition: all 0.12s ease; padding: 0;';

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.ngZone.run(() => {
          this.createMapping.emit(element.id);
        });
      });

      btn.addEventListener('mouseenter', () => {
        btn.style.background = '#3b82f6';
        btn.style.color = 'white';
        btn.style.transform = 'scale(1.1)';
      });

      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'white';
        btn.style.color = '#3b82f6';
        btn.style.transform = 'scale(1)';
      });

      btn.addEventListener('mouseenter', () => {
        const timeout = this.hideTimeouts.get(element.id);
        if (timeout) {
          clearTimeout(timeout);
          this.hideTimeouts.delete(element.id);
        }
      });

      btn.addEventListener('mouseleave', () => {
        const timeout = setTimeout(() => {
          container.classList.remove('bpmn-mapping-visible');
          this.hideTimeouts.delete(element.id);
        }, 150);
        this.hideTimeouts.set(element.id, timeout);
      });

      const container = document.createElement('div');
      container.style.cssText = 'pointer-events: none;';
      container.className = 'bpmn-mapping-container';
      container.appendChild(btn);

      this.buttonContainers.set(element.id, container);

      try {
        const position = {
          top: element.height - 8,
          right: -8
        };
        const overlayId = this.overlays.add(element.id, {
          position,
          html: container
        });
        this.mappingOverlayIds.push(overlayId);
      } catch (e) {
      }
    });

    this.hoverListener = (event: any) => {
      if (!event.element || this.mappingMode) return;

      const container = this.buttonContainers.get(event.element.id);
      if (container) {
        const timeout = this.hideTimeouts.get(event.element.id);
        if (timeout) {
          clearTimeout(timeout);
          this.hideTimeouts.delete(event.element.id);
        }
        container.classList.add('bpmn-mapping-visible');
      }
    };

    this.outListener = (event: any) => {
      if (!event.element || this.mappingMode) return;

      const container = this.buttonContainers.get(event.element.id);
      if (container) {
        const timeout = setTimeout(() => {
          container.classList.remove('bpmn-mapping-visible');
          this.hideTimeouts.delete(event.element.id);
        }, 150);
        this.hideTimeouts.set(event.element.id, timeout);
      }
    };

    eventBus.on('element.hover', this.hoverListener);
    eventBus.on('element.out', this.outListener);
  }

  private hoverListener: ((event: any) => void) | null = null;
  private outListener: ((event: any) => void) | null = null;
  private updateRemoveButtons(): void {
    this.removeButtonOverlayIds.forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.removeButtonOverlayIds = [];

    this.removeButtonHideTimeouts.forEach(timeout => clearTimeout(timeout));
    this.removeButtonHideTimeouts.clear();
    this.removeButtonContainers.clear();

    if (!this.viewer || !this.overlays || !this.enableMappingButtons) return;

    const elementRegistry = this.viewer.get('elementRegistry');
    const eventBus = this.viewer.get('eventBus');
    const allElements = elementRegistry.getAll();

    const activityToSourceMap = new Map<string, string>();
    if (this.editableInstructions) {
      this.editableInstructions.forEach((instr: any) => {
        const sourceId = instr.sourceActivityIds?.[0];
        const targetId = instr.targetActivityIds?.[0];
        if (sourceId && targetId) {
          activityToSourceMap.set(sourceId, sourceId);
          activityToSourceMap.set(targetId, sourceId);
        }
      });
    }

    allElements.forEach((element: any) => {
      if (!element.businessObject || element.type === 'label') return;

      if (!element.parent) return;

      const isExcludedStartEvent = element.type === 'bpmn:StartEvent' && !this.isEventSubprocessStartEvent(element);
      if (isExcludedStartEvent ||
          element.type === 'bpmn:EndEvent' ||
          element.type === 'bpmn:SequenceFlow' ||
          element.type === 'bpmn:Process' ||
          element.type === 'bpmn:Participant' ||
          element.type === 'bpmn:Collaboration' ||
          element.type.includes('Annotation')) {
        return;
      }

      const isFlowNode = element.type && (
        element.type.includes('Task') ||
        element.type.includes('IntermediateCatchEvent') ||
        element.type.includes('IntermediateThrowEvent') ||
        element.type.includes('BoundaryEvent') ||
        element.type.includes('Gateway') ||
        element.type.includes('SubProcess') ||
        element.type.includes('CallActivity')
      );

      const isEventSubprocessStart = this.isEventSubprocessStartEvent(element);

      if (!isFlowNode && !isEventSubprocessStart) return;

      const isMapped = this.mappedActivityIds.has(element.id);

      if (!isMapped) return;

      const sourceActivityId = activityToSourceMap.get(element.id);
      if (!sourceActivityId) return;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bpmn-mapping-button bpmn-mapping-remove';

      const xIcon = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 16 16"><path stroke="currentColor" stroke-width="1.8" stroke-linecap="round" d="M3 3 L13 13 M13 3 L3 13"/></svg>';
      btn.innerHTML = xIcon;
      btn.setAttribute('aria-label', 'Remove mapping');
      btn.title = 'Remove mapping';

      btn.style.cssText = `
        width: 22px;
        height: 22px;
        background: white;
        color: #6b7280;
        border: 1px solid #d1d5db;
        border-radius: 50%;
        cursor: pointer;
        pointer-events: auto;
        display: flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 0 0 2px #fff;
        transition: all 0.2s ease;
        padding: 0;
        font-size: 12px;
        line-height: 1;
      `.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.ngZone.run(() => {
          this.deleteMapping.emit(sourceActivityId);
        });
      });

      btn.addEventListener('mouseenter', () => {
        btn.style.background = '#dc2626';
        btn.style.borderColor = '#dc2626';
        btn.style.color = 'white';
      });

      btn.addEventListener('mouseleave', () => {
        btn.style.background = 'white';
        btn.style.borderColor = '#d1d5db';
        btn.style.color = '#6b7280';
      });

      btn.addEventListener('mousedown', () => {
        btn.style.background = '#b91c1c';
        btn.style.width = '20px';
        btn.style.height = '20px';
      });

      btn.addEventListener('mouseup', () => {
        btn.style.width = '22px';
        btn.style.height = '22px';
        btn.style.background = '#dc2626';
      });

      btn.addEventListener('focus', () => {
        btn.style.boxShadow = '0 0 0 2px #2563eb';
      });

      btn.addEventListener('blur', () => {
        btn.style.boxShadow = '0 0 0 2px #fff';
      });

      btn.addEventListener('mouseenter', () => {
        this.removeButtonHovered.set(element.id, true);
        this.updateRemoveButtonsVisibility();
      });

      btn.addEventListener('mouseleave', () => {
        this.removeButtonHovered.set(element.id, false);
        this.updateRemoveButtonsVisibility();
      });

      const container = document.createElement('div');
      container.style.cssText = `
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        transition: opacity 120ms ease 200ms, visibility 0s linear 200ms;
      `.replace(/\n/g, ' ').replace(/\s+/g, ' ').trim();
      container.appendChild(btn);

      this.removeButtonContainers.set(element.id, container);

      try {
        const position = {
          top: element.height - 3,
          left: element.width - 3
        };
        const overlayId = this.overlays.add(element.id, {
          position,
          html: container
        });
        this.removeButtonOverlayIds.push(overlayId);
      } catch (e) {
      }
    });

  }

  private updateRemoveButtonsVisibility(): void {
    this.removeButtonContainers.forEach((container, activityId) => {
      const isHovered = this.hoveredRemoveButtonActivityIds.has(activityId);
      const isButtonHovered = this.removeButtonHovered.get(activityId) === true;
      const shouldBeVisible = isHovered || isButtonHovered;

      if (shouldBeVisible) {
        container.style.opacity = '1';
        container.style.visibility = 'visible';
        container.style.transition = 'opacity 120ms ease 0ms, visibility 0s linear 0ms';
      } else {
        container.style.opacity = '0';
        container.style.visibility = 'hidden';
        container.style.transition = 'opacity 120ms ease 200ms, visibility 0s linear 200ms';
      }
    });
  }

  private updateTargetHighlights(): void {
    this.targetHighlightOverlayIds.forEach(id => {
      try { this.overlays?.remove(id); } catch (_) {}
    });
    this.targetHighlightOverlayIds = [];

    if (!this.viewer || !this.highlightTargets) return;

    const canvas = this.viewer.get('canvas');
    const elementRegistry = this.viewer.get('elementRegistry');
    const allElements = elementRegistry.getAll();

    allElements.forEach((element: any) => {
      if (!element.businessObject || element.type === 'label') return;

      // Exclude root elements (planes) - they have no parent and represent diagram roots
      if (!element.parent) return;

      const isExcludedStartEvent = element.type === 'bpmn:StartEvent' && !this.isEventSubprocessStartEvent(element);
      if (isExcludedStartEvent ||
          element.type === 'bpmn:EndEvent' ||
          element.type === 'bpmn:SequenceFlow' ||
          element.type === 'bpmn:Process' ||
          element.type === 'bpmn:Participant' ||
          element.type === 'bpmn:Collaboration' ||
          element.type.includes('Annotation')) {
        return;
      }

      const isFlowNode = element.type && (
        element.type.includes('Task') ||
        element.type.includes('IntermediateCatchEvent') ||
        element.type.includes('IntermediateThrowEvent') ||
        element.type.includes('BoundaryEvent') ||
        element.type.includes('Gateway') ||
        element.type.includes('SubProcess') ||
        element.type.includes('CallActivity')
      );

      const isEventSubprocessStart = this.isEventSubprocessStartEvent(element);

      if (!isFlowNode && !isEventSubprocessStart) return;

      try {
        canvas.addMarker(element.id, 'target-highlight');

        const canvasContainer = this.canvasRef.nativeElement;
        const elementNode = canvasContainer.querySelector(`[data-element-id="${element.id}"]`);
        if (elementNode) {
          (elementNode as HTMLElement).style.cursor = 'crosshair';
          const clickHandler = (e: Event) => {
            e.stopPropagation();
            this.ngZone.run(() => {
              this.selectTarget.emit(element.id);
            });
            canvas.removeMarker(element.id, 'target-highlight');
            (elementNode as HTMLElement).style.cursor = '';
            elementNode.removeEventListener('click', clickHandler);
          };
          elementNode.addEventListener('click', clickHandler);
        }
      } catch (e) {
        console.warn('Could not highlight target', element.id, e);
      }
    });

    if (this.mappingMode) {
      const canvasContainer = this.canvasRef.nativeElement.querySelector('.djs-container');
      if (canvasContainer) {
        (canvasContainer as HTMLElement).style.cursor = 'crosshair';
      }
    }
  }


  /**
   * Click on a migration badge: an invalid mapping always shows its errors; a valid one only
   * opens a popover when there is something to show in it, and selects the mapping arrow.
   */
  private onMigrationBadgeClick(badge: ActivityBadge, anchor: HTMLElement): void {
    const shouldShowPopover = badge.migrationStatus === 'invalid' || this.shouldShowValidPopover(badge.activityId);
    if (shouldShowPopover) {
      this.showMappingPopover(badge.activityId, badge.migrationStatus!, anchor, badge);
    }
    if (badge.migrationStatus === 'valid') {
      this.selectMappedActivity.emit(badge.activityId);
    }
  }

  private shouldShowValidPopover(activityId: string): boolean {
    const element = this.getElement(activityId);
    if (element !== null && this.isEventType(element.type) && this.isSourceViewer) {
      // A valid mapping popover only shows the "Update event trigger" checkbox or the note
      // explaining why it is unavailable. Elements with neither (event-based gateway,
      // intermediate throw event, plain start/end event...) would open an empty popover.
      const state = getEventTriggerState(this.getBpmnDomElement(activityId));
      if (state.available || state.unavailableReason) {
        return true;
      }
    }

    if (element !== null && element.type === 'bpmn:UserTask' && this.isSourceViewer
        && getEventTriggerState(this.getBpmnDomElement(activityId)).available) {
      return true;
    }

    let targetActivityId = activityId;
    const instruction = this.editableInstructions?.find(instr =>
      instr.sourceActivityIds[0] === activityId || instr.targetActivityIds[0] === activityId
    );
    if (instruction) {
      targetActivityId = instruction.targetActivityIds[0];
    }

    const dependency = this.targetMultiInstanceDependencies.get(targetActivityId);
    return !!(dependency && dependency.parentHasError);
  }

  private showMappingPopover(activityId: string, status: 'valid' | 'invalid' | 'unmapped', anchor: HTMLElement, badge: ActivityBadge): void {
    if (status === 'unmapped') return;
    this.closeMappingPopover();

    const popover = document.createElement('div');
    popover.className = 'bpmn-mapping-popover';

    let targetActivityId = activityId;
    const instruction = this.editableInstructions?.find(instr =>
      instr.sourceActivityIds[0] === activityId || instr.targetActivityIds[0] === activityId
    );
    if (instruction) {
      targetActivityId = instruction.targetActivityIds[0];
    }

    const dependency = this.targetMultiInstanceDependencies.get(targetActivityId);
    const isVariantC = status === 'valid' && dependency && dependency.parentHasError;

    if (isVariantC) {
      popover.className = 'bpmn-mapping-popover bpmn-mapping-popover--variant-c';
    }

    const titleContainer = document.createElement('div');
    titleContainer.className = 'bpmn-mapping-popover__title';

    const titleText = document.createElement('span');
    titleText.textContent = status === 'valid' ? 'Mapping' : 'Mapping Error';
    titleContainer.appendChild(titleText);

    if (isVariantC) {
      const badge = document.createElement('span');
      badge.className = 'bpmn-mapping-popover__title-badge bpmn-mapping-popover__title-badge--warning';
      badge.textContent = '⚠ Parent in error';
      titleContainer.appendChild(badge);
    }

    popover.appendChild(titleContainer);

    if (isVariantC && dependency) {
      const linkedLine = document.createElement('div');
      linkedLine.className = 'bpmn-mapping-popover__linked-parent';

      const parentSourceName = this.getActivityName(dependency.parentSourceActivityId);
      const parentTargetName = dependency.parentName;

      linkedLine.textContent = `Linked to ${parentSourceName} → ${parentTargetName}`;

      const detailText = `This mapping may depend on the mapping '${parentSourceName}' → '${parentTargetName}', which currently has an error. The plan stays invalid until that mapping is fixed.`;
      linkedLine.title = detailText;
      linkedLine.setAttribute('aria-label', detailText);

      popover.appendChild(linkedLine);
    }

    if (status === 'invalid') {
      const errorList = document.createElement('div');
      errorList.className = 'bpmn-mapping-popover__errors';

      const failures = this.getFailuresForActivity(activityId);

      if (failures && failures.length > 0) {
        failures.forEach(failure => {
          const formatted = this.formatValidationMessage(failure);

          const errorItem = document.createElement('div');
          errorItem.className = 'bpmn-mapping-popover__error-item';
          errorItem.textContent = formatted.primary;

          if (formatted.primary !== formatted.raw) {
            errorItem.title = formatted.raw;
            const rawMessage = document.createElement('div');
            rawMessage.className = 'bpmn-mapping-popover__error-raw';
            rawMessage.textContent = formatted.raw;
            errorItem.appendChild(rawMessage);
          }

          errorList.appendChild(errorItem);
        });
      } else {
        const errorItem = document.createElement('div');
        errorItem.className = 'bpmn-mapping-popover__error-item';
        errorItem.textContent = 'Unknown validation error';
        errorList.appendChild(errorItem);
      }

      popover.appendChild(errorList);
    }

    if (status === 'valid' && this.isSourceViewer && !isVariantC) {
      const bpmnDomElement = this.getBpmnDomElement(activityId);

      if (bpmnDomElement) {
        const state = getEventTriggerState(bpmnDomElement);

        if (state.available) {
          const checkboxContainer = document.createElement('label');
          checkboxContainer.className = 'bpmn-mapping-popover__checkbox';

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = this.getUpdateEventTriggerForActivity(activityId);

          if (state.forced) {
            checkbox.disabled = true;
            checkbox.checked = true;
          }

          checkbox.addEventListener('change', () => {
            this.ngZone.run(() => {
              this.updateEventTrigger(activityId, checkbox.checked);
            });
          });

          const label = document.createElement('span');
          label.textContent = 'Update event trigger';

          checkboxContainer.appendChild(checkbox);
          checkboxContainer.appendChild(label);
          popover.appendChild(checkboxContainer);
        } else if (state.unavailableReason) {
          const note = document.createElement('div');
          note.className = 'bpmn-mapping-popover__note';

          let noteText = '';
          if (state.unavailableReason === 'noMessageRef') {
            noteText = 'Update event trigger is not available: this receive task has no message reference.';
          } else if (state.unavailableReason === 'noPersistentTrigger') {
            noteText = 'Update event trigger is not available: this event does not have a persistent trigger to update.';
          }

          note.textContent = noteText;
          popover.appendChild(note);
        }
      }
    }

    if (status !== 'valid' || isVariantC) {
      const instructions = this.editableInstructions || [];
      let sourceActivityIdToDelete: string | null = null;

      for (const instruction of instructions) {
        const isSource = instruction.sourceActivityIds.includes(activityId);
        const isTarget = instruction.targetActivityIds.includes(activityId);

        if (isSource || isTarget) {
          sourceActivityIdToDelete = instruction.sourceActivityIds[0];
          break;
        }
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'bpmn-mapping-popover__remove-btn';
      removeBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 16 16"><path fill="currentColor" d="M4.646 4.646a.5.5 0 0 1 .708 0L8 7.293l2.646-2.647a.5.5 0 0 1 .708.708L8.707 8l2.647 2.646a.5.5 0 0 1-.708.708L8 8.707l-2.646 2.647a.5.5 0 0 1-.708-.708L7.293 8 4.646 5.354a.5.5 0 0 1 0-.708z"/></svg><span>Remove mapping</span>';
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.ngZone.run(() => {
          if (sourceActivityIdToDelete) {
            this.deleteMapping.emit(sourceActivityIdToDelete);
          }
          this.closeMappingPopover();
        });
      });
      popover.appendChild(removeBtn);
    }

    const arrow = document.createElement('div');
    arrow.className = 'bpmn-mapping-popover__arrow';
    popover.appendChild(arrow);

    popover.style.position = 'fixed';
    popover.style.zIndex = '10000';
    document.body.appendChild(popover);
    this.activePopover = popover;

    const anchorRect = anchor.getBoundingClientRect();

    let top = anchorRect.bottom + 8;
    let left = anchorRect.left;
    let arrowLeft = 12;
    let isFlippedVertically = false;

    const popoverRect = popover.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;

    if (left + popoverRect.width > viewportWidth - 10) {
      left = anchorRect.right - popoverRect.width;
      arrowLeft = popoverRect.width - anchorRect.width / 2 - 6;
    }

    if (top + popoverRect.height > viewportHeight - 10) {
      top = anchorRect.top - popoverRect.height - 8;
      isFlippedVertically = true;
    }

    if (left < 10) {
      left = 10;
      arrowLeft = anchorRect.left - 10 + anchorRect.width / 2 - 6;
    }

    if (top < 10) {
      top = 10;
    }

    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;

    arrow.style.left = `${Math.max(6, Math.min(arrowLeft, popoverRect.width - 18))}px`;
    if (isFlippedVertically) {
      arrow.style.top = 'auto';
      arrow.style.bottom = '-6px';
      arrow.style.transform = 'rotate(225deg)';
    } else {
      arrow.style.top = '-6px';
      arrow.style.bottom = 'auto';
      arrow.style.transform = 'rotate(45deg)';
    }

    const closeOnEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        this.ngZone.run(() => this.closeMappingPopover());
      }
    };

    const closeOnClickOutside = (e: MouseEvent) => {
      if (!popover.contains(e.target as Node) && !anchor.contains(e.target as Node)) {
        this.ngZone.run(() => this.closeMappingPopover());
      }
    };

    const closeOnViewboxChange = () => {
      this.ngZone.run(() => this.closeMappingPopover());
    };

    document.addEventListener('keydown', closeOnEsc);
    document.addEventListener('click', closeOnClickOutside);

    if (this.viewer) {
      const eventBus = this.viewer.get('eventBus');
      eventBus.on('canvas.viewbox.changed', closeOnViewboxChange);
      this.popoverViewboxListener = () => {
        eventBus.off('canvas.viewbox.changed', closeOnViewboxChange);
      };
    }

    this.popoverCleanup = () => {
      document.removeEventListener('keydown', closeOnEsc);
      document.removeEventListener('click', closeOnClickOutside);
    };
  }

  private closeMappingPopover(): void {
    if (this.activePopover) {
      this.activePopover.remove();
      this.activePopover = null;
    }
    if (this.popoverCleanup) {
      this.popoverCleanup();
      this.popoverCleanup = null;
    }
    if (this.popoverViewboxListener) {
      this.popoverViewboxListener();
      this.popoverViewboxListener = null;
    }
  }

  private formatValidationMessage(rawMessage: string): { primary: string; raw: string } {
    const incompatibleTypesPattern = /^Activities have incompatible types \((.+?) is not compatible with (.+?)\)$/;
    const incompatibleMatch = rawMessage.match(incompatibleTypesPattern);

    if (incompatibleMatch) {
      const sourceBehavior = incompatibleMatch[1];
      const targetBehavior = incompatibleMatch[2];

      const isParallelToSequential =
        sourceBehavior === 'ParallelMultiInstanceActivityBehavior' &&
        targetBehavior === 'SequentialMultiInstanceActivityBehavior';
      const isSequentialToParallel =
        sourceBehavior === 'SequentialMultiInstanceActivityBehavior' &&
        targetBehavior === 'ParallelMultiInstanceActivityBehavior';

      if (isParallelToSequential) {
        return {
          primary: 'Incompatible activity types: parallel multi-instance cannot be mapped to sequential multi-instance',
          raw: rawMessage
        };
      } else if (isSequentialToParallel) {
        return {
          primary: 'Incompatible activity types: sequential multi-instance cannot be mapped to parallel multi-instance',
          raw: rawMessage
        };
      } else {
        return {
          primary: rawMessage,
          raw: rawMessage
        };
      }
    }

    const descendantPattern = /^Target activity\s+['"](.+?)['"]\s+is a descendant of multi-instance body\s+['"](.+?)['"]\s+that is not mapped from the source process definition\.?$/;
    const descendantMatch = rawMessage.match(descendantPattern);

    if (descendantMatch) {
      const targetActivityId = descendantMatch[1];
      const bodyId = descendantMatch[2];

      const parentId = bodyId.replace(/#multiInstanceBody$/, '');

      const targetName = this.getActivityName(targetActivityId);
      const parentName = this.getActivityName(parentId);

      if (parentId === targetActivityId) {
        return {
          primary: `'${targetName}' is multi-instance in the target process, but no source activity is mapped to it. Map a multi-instance source activity to it, or remove this mapping.`,
          raw: rawMessage
        };
      }

      return {
        primary: `'${targetName}' is inside the multi-instance '${parentName}', which no source activity is mapped to. Map the parent first, or remove this mapping.`,
        raw: rawMessage
      };
    }

    return {
      primary: rawMessage,
      raw: rawMessage
    };
  }


  private getActivityName(activityId: string): string {
    if (this.targetElementNames && this.targetElementNames.has(activityId)) {
      const name = this.targetElementNames.get(activityId);
      if (name && name.trim()) {
        return name.trim();
      }
    }

    if (this.viewer) {
      try {
        const elementRegistry = this.viewer.get('elementRegistry');
        const element = elementRegistry.get(activityId);

        if (element && element.businessObject) {
          const name = element.businessObject.name;
          if (name && name.trim()) {
            return name.trim();
          }
        }
      } catch (e) {
      }
    }

    return activityId;
  }

  private getFailuresForActivity(activityId: string): string[] {
    if (!this.migrationReport) return [];

    const instructions = this.editableInstructions || [];
    const validationStates = parseInstructionReports(this.migrationReport, instructions);

    const accumulatedFailures: string[] = [];

    const activityIdsToCheck = [activityId, `${activityId}#multiInstanceBody`];

    for (let i = 0; i < instructions.length; i++) {
      const instruction = instructions[i];
      const sourceId = instruction.sourceActivityIds[0];
      const targetId = instruction.targetActivityIds[0];

      const isRelevant = activityIdsToCheck.some(id =>
        instruction.sourceActivityIds.includes(id) || instruction.targetActivityIds.includes(id)
      );

      if (isRelevant) {
        const state = validationStates.find(
          s => s.sourceActivityId === sourceId && s.targetActivityId === targetId
        );

        if (state && state.failures.length > 0) {
          accumulatedFailures.push(...state.failures);
        }
      }
    }

    return accumulatedFailures;
  }

  private isEventType(type: string): boolean {
    return !!(type && (
      type.includes('Event') ||
      type === 'bpmn:ReceiveTask'
    ));
  }


  private getBpmnDomElement(activityId: string): Element | null {
    if (!this.xml) return null;

    try {
      let doc: Document;
      if (this.cachedXml === this.xml && this.cachedDocument) {
        doc = this.cachedDocument;
      } else {
        const parser = new DOMParser();
        doc = parser.parseFromString(this.xml, 'text/xml');
        this.cachedXml = this.xml;
        this.cachedDocument = doc;
      }

      const element = doc.querySelector(`[id="${activityId}"]`);
      return element;
    } catch (e) {
      return null;
    }
  }



  private getUpdateEventTriggerForActivity(activityId: string): boolean {
    const instructions = this.editableInstructions || [];
    const instruction = instructions.find(instr => instr.sourceActivityIds.includes(activityId));
    return instruction?.updateEventTrigger || false;
  }

  private updateEventTrigger(activityId: string, value: boolean): void {
    this.updateEventTriggerChange.emit({ sourceActivityId: activityId, value });
  }

  private getElementDisplayName(element: any): string {
    if (element.businessObject?.name) return element.businessObject.name;
    const id = element.id || '';
    return id.endsWith('_plane') ? id.slice(0, -6) : id;
  }

  private updateSubprocessStack(element: any): void {
    if (!element) return;

    if (element.type === 'bpmn:Process' || element.type === 'bpmn:Collaboration') {
      this.subprocessStack = [];
    } else {
      const elementShapeId = element.businessObject?.id || element.id;
      const existingIndex = this.subprocessStack.findIndex(item => item.id === elementShapeId);
      if (existingIndex >= 0) {
        this.subprocessStack = this.subprocessStack.slice(0, existingIndex);
      } else if (this.currentRootElement) {
        const name = this.getElementDisplayName(this.currentRootElement);
        const subprocessId = this.currentRootElement.businessObject?.id || this.currentRootElement.id;
        this.subprocessStack.push({ id: subprocessId, name, element: this.currentRootElement });
      }
    }

    this.currentRootElement = element;

    if (this.subprocessStack.length === 0) {
      this.subprocessBreadcrumb = [];
      this.windowStart = 0;
    } else {
      const currentName = this.getElementDisplayName(element);
      this.subprocessBreadcrumb = [...this.subprocessStack.map(item => item.name), currentName];
      const n = this.subprocessBreadcrumb.length;
      this.windowStart = n > 5 ? Math.max(1, n - 3) : 0;
    }

    this.cdr.detectChanges();

    const path = this.getLinkedNavigationPath();
    const eventPayload = {
      path,
      depth: path.length,
      breadcrumb: [...this.subprocessBreadcrumb]
    };
    this.navigationChange.emit(eventPayload);
  }

  private checkEventSubprocessScope(element: any): boolean {
    let current = element.parent;
    while (current) {
      if (current.type === 'bpmn:SubProcess' && current.businessObject?.triggeredByEvent) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }

  private isEventSubprocessStartEvent(element: any): boolean {
    if (!element || element.type !== 'bpmn:StartEvent') {
      return false;
    }

    const parent = element.parent;
    if (!parent || parent.type !== 'bpmn:SubProcess' || !parent.businessObject?.triggeredByEvent) {
      return false;
    }

    const eventDefinitions = element.businessObject?.eventDefinitions;
    if (!eventDefinitions || eventDefinitions.length === 0) {
      return false;
    }

    const supportedTypes = ['bpmn:MessageEventDefinition', 'bpmn:TimerEventDefinition',
                           'bpmn:SignalEventDefinition', 'bpmn:ConditionalEventDefinition'];
    return eventDefinitions.some((def: any) =>
      supportedTypes.includes(def.$type)
    );
  }

  private checkMultiInstanceScope(element: any): boolean {
    let current = element.parent;
    while (current) {
      if (current.type === 'bpmn:SubProcess' && current.businessObject?.loopCharacteristics) {
        return true;
      }
      current = current.parent;
    }
    return false;
  }

  private destroyViewer(): void {
    if (this.viewer) {
      this.clearAllOverlays();
      this.viewer.destroy();
      this.viewer = null;
      this.overlays = null;
      this.isViewerReady = false;
      this.currentXml = null;
    }
  }

  navigateToSubprocessLevel(index: number): void {
    const item = this.subprocessStack[index];
    if (!item || !this.viewer) {
      return;
    }

    try {
      const canvas = this.viewer.get('canvas');
      canvas.setRootElement(item.element);
    } catch (e: any) {
    }
  }

  navigateToSubprocessById(activityId: string): boolean {
    try {
      if (!this.viewer) {
        return false;
      }

      const elementRegistry = this.viewer.get('elementRegistry');
      const canvas = this.viewer.get('canvas');
      const shapeElement = elementRegistry.get(activityId);

      if (!shapeElement) {
        return false;
      }

      const isSubprocess = shapeElement.type === 'bpmn:SubProcess' ||
                           shapeElement.type === 'bpmn:Transaction' ||
                           shapeElement.type === 'bpmn:AdHocSubProcess';
      if (!isSubprocess) {
        return false;
      }

      const planeId = activityId + '_plane';
      const planeElement = elementRegistry.get(planeId);

      if (!planeElement) {
        return false;
      }

      canvas.setRootElement(planeElement);
      return true;

    } catch (e: any) {
      return false;
    }
  }

  navigateToRoot(): boolean {
    if (!this.viewer || !this.initialRootElement) {
      return false;
    }

    try {
      const canvas = this.viewer.get('canvas');
      canvas.setRootElement(this.initialRootElement);
      return true;
    } catch (e: any) {
      return false;
    }
  }

  navigateToPath(pathIds: string[]): number {
    try {
      if (!this.viewer) {
        return 0;
      }

      if (pathIds.length === 0) {
        this.navigateToRoot();
        return 0;
      }

      const currentPath = this.getLinkedNavigationPath();

      let commonPrefixLength = 0;
      const minLength = Math.min(currentPath.length, pathIds.length);
      for (let i = 0; i < minLength; i++) {
        if (currentPath[i] === pathIds[i]) {
          commonPrefixLength++;
        } else {
          break;
        }
      }

      if (commonPrefixLength < currentPath.length) {
        if (commonPrefixLength === 0) {
          const success = this.navigateToRoot();
          if (!success) {
            return 0;
          }
        } else {
          const ancestorId = pathIds[commonPrefixLength - 1];
          const ancestorPlaneId = ancestorId + '_plane';

          const elementRegistry = this.viewer.get('elementRegistry');
          const planeElement = elementRegistry.get(ancestorPlaneId);

          if (!planeElement) {
            this.navigateToRoot();
          } else {
            const canvas = this.viewer.get('canvas');
            canvas.setRootElement(planeElement);
          }
        }
      }

      let depth = commonPrefixLength;
      for (let i = commonPrefixLength; i < pathIds.length; i++) {
        const id = pathIds[i];
        const success = this.navigateToSubprocessById(id);
        if (!success) {
          break;
        }
        depth++;
      }

      return depth;

    } catch (e: any) {
      return this.getLinkedNavigationPath().length;
    }
  }

  navigateUp(levels: number): void {
    if (!this.viewer || levels <= 0) return;

    const currentPath = this.getLinkedNavigationPath();
    const currentDepth = currentPath.length;
    const targetDepth = Math.max(0, currentDepth - levels);

    if (targetDepth === 0) {
      this.navigateToRoot();
    } else {
      const targetPath = currentPath.slice(0, targetDepth);
      this.navigateToPath(targetPath);
    }
  }

  getCurrentDepth(): number {
    return this.getLinkedNavigationPath().length;
  }

  getLinkedNavigationPath(): string[] {
    const path: string[] = [];

    for (const item of this.subprocessStack) {
      if (item.element?.type === 'bpmn:Process' || item.element?.type === 'bpmn:Collaboration') {
        continue;
      }
      if (item.id?.startsWith('__implicitroot_')) {
        continue;
      }
      path.push(item.id);
    }
    if (this.currentRootElement &&
        this.currentRootElement.type !== 'bpmn:Process' &&
        this.currentRootElement.type !== 'bpmn:Collaboration') {
      const currentId = this.currentRootElement.businessObject?.id || this.currentRootElement.id;

      if (currentId && !currentId.startsWith('__implicitroot_')) {
        path.push(currentId);
      }
    }

    return path;
  }

  findSubprocessByName(name: string, type?: string): string | null {
    if (!this.viewer) return null;

    const elementRegistry = this.viewer.get('elementRegistry');
    const canvas = this.viewer.get('canvas');
    const currentRoot = canvas.getRootElement();

    if (!currentRoot) return null;

    const children = currentRoot.children || [];
    const matches: any[] = [];

    for (const child of children) {
      const isSubprocess = child.type === 'bpmn:SubProcess' || child.type === 'bpmn:AdHocSubProcess';
      if (!isSubprocess) continue;

      const childName = child.businessObject?.name || child.id;
      if (childName === name) {
        if (!type || child.type === type) {
          matches.push(child);
        }
      }
    }

    return matches.length === 1 ? matches[0].id : null;
  }

  shiftWindowLeft(): void {
    this.windowStart = Math.max(1, this.windowStart - 3);
  }

  shiftWindowRight(): void {
    const n = this.subprocessBreadcrumb.length;
    this.windowStart = Math.min(n - 4, this.windowStart + 3);
  }

  zoomIn(): void {
    if (this.viewer) {
      const canvas = this.viewer.get('canvas');
      canvas.zoom(canvas.zoom() * 1.2);
    }
  }

  zoomOut(): void {
    if (this.viewer) {
      const canvas = this.viewer.get('canvas');
      canvas.zoom(canvas.zoom() / 1.2);
    }
  }

  resetZoom(): void {
    if (this.viewer && this.isContainerVisible()) {
      const canvas = this.viewer.get('canvas');
      this.safeZoomFit(canvas);
    }
  }

  resize(): void {
    if (!this.viewer) return;

    requestAnimationFrame(() => {
      if (!this.viewer || !this.isContainerVisible()) return;

      try {
        const canvas = this.viewer.get('canvas');
        canvas.resized();
        this.safeZoomFit(canvas);
      } catch (e) {
      }
    });
  }

  onContainerVisible(): void {
    if (this.needsZoomFit && this.viewer && this.isContainerVisible()) {
      try {
        const canvas = this.viewer.get('canvas');
        this.safeZoomFit(canvas);
        this.needsZoomFit = false;
      } catch (e) {
      }
    }
  }


  private safeZoomFit(canvas: any): void {
    try {
      const viewbox = canvas.viewbox();
      if (viewbox && isFinite(viewbox.width) && isFinite(viewbox.height) &&
          viewbox.width > 0 && viewbox.height > 0) {
        canvas.zoom('fit-viewport', 'auto');
      }
    } catch (e) {
    }
  }

  scrollToElement(elementId: string): void {
    if (!this.viewer) return;

    if (this.needsZoomFit && this.isContainerVisible()) {
      this.onContainerVisible();
    }

    const canvas = this.viewer.get('canvas');
    const elementRegistry = this.viewer.get('elementRegistry');
    const element = elementRegistry.get(elementId);

    if (element) {
      canvas.scrollToElement(element);
    }
  }

  getElement(elementId: string): BpmnElement | null {
    if (!this.viewer) return null;

    const elementRegistry = this.viewer.get('elementRegistry');
    const element = elementRegistry.get(elementId);

    if (element) {
      return {
        id: element.id,
        type: element.type,
        name: element.businessObject?.name
      };
    }
    return null;
  }

  getAllElements(): any[] {
    if (!this.viewer) return [];
    const elementRegistry = this.viewer.get('elementRegistry');
    return elementRegistry.getAll();
  }

  /**
   * Envelope buttons on the given elements (element id -> message name).
   * `labelFor` replaces the default "Correlate message: <name>" label, e.g. for an envelope that opens a called instance.
   */
  addCorrelateOverlays(
    messageNodes: Map<string, string>,
    onClick: (messageName: string, activityId?: string) => void,
    labelFor?: (messageName: string) => string
  ): void {
    if (!this.viewer || !this.overlays) return;
    this.clearCorrelateOverlays();

    const elementRegistry = this.viewer.get('elementRegistry');
    const eventBus = this.viewer.get('eventBus');

    const hostBoundaryCount = new Map<string, number>();
    const envelope = '<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 16 16"><path fill="currentColor" d="M0 4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H2a2 2 0 0 1-2-2zm2-1a1 1 0 0 0-1 1v.217l7 4.2 7-4.2V4a1 1 0 0 0-1-1zm13 2.383-4.708 2.825L15 11.105V5.383zm-.034 6.876-5.64-3.471L8 9.583l-1.326-.795-5.64 3.47A1 1 0 0 0 2 13h12a1 1 0 0 0 .966-.741zM1 11.105l4.708-2.897L1 5.383v5.722z"/></svg>';

    messageNodes.forEach((messageName, elementId) => {
      const element = elementRegistry.get(elementId);
      let anchorId = elementId;
      let position: { top: number; right: number };

      if (element?.type === 'bpmn:BoundaryEvent' && element.host) {
        const hostId: string = element.host.id;
        const idx = hostBoundaryCount.get(hostId) ?? 0;
        hostBoundaryCount.set(hostId, idx + 1);
        anchorId = hostId;
        position = this.correlateOverlayPosition('bpmn:BoundaryEvent', idx);
      } else {
        position = this.correlateOverlayPosition(element?.type ?? '', 0);
      }

      const btn = document.createElement('button');
      btn.className = 'bpmn-correlate-overlay bpmn-correlate-overlay--hidden';
      const correlateLabel = labelFor
        ? labelFor(messageName)
        : this.translate.instant('common.viewer.correlateMessage', { name: messageName });
      btn.title = correlateLabel;
      btn.setAttribute('aria-label', correlateLabel);
      btn.dataset['correlateLabel'] = correlateLabel;
      btn.innerHTML = envelope;
      this.applyCorrelateOverlayState(btn);
      btn.addEventListener('click', (e: Event) => {
        e.stopPropagation();
        if (this.correlateOverlaysDisabledReason !== null) return;
        this.ngZone.run(() => onClick(messageName, elementId));
      });

      try {
        const id = this.overlays.add(anchorId, { position, html: btn });
        this.correlateOverlayIds.push(id);

        this.correlateOverlayData.set(id, { btn, elementId, anchorId, hideTimer: null });

        this.ngZone.runOutsideAngular(() => {
          this.setupCorrelateOverlayHover(id, elementId, anchorId, btn, eventBus, elementRegistry);
        });
      } catch (_) {}
    });
  }

  /**
   * Disabled envelopes (the reason as tooltip, no click), or back to normal with null. Also applies to the
   * envelopes added later. Only the process view calls it; by default (instance view) the envelopes are enabled.
   */
  setCorrelateOverlaysDisabled(reason: string | null): void {
    this.correlateOverlaysDisabledReason = reason;
    this.correlateOverlayData.forEach(data => this.applyCorrelateOverlayState(data.btn));
  }

  private applyCorrelateOverlayState(btn: HTMLButtonElement): void {
    const reason = this.correlateOverlaysDisabledReason;
    btn.classList.toggle('bpmn-correlate-overlay--disabled', reason !== null);
    if (reason !== null) {
      btn.setAttribute('aria-disabled', 'true');
      btn.title = reason;
    } else {
      btn.removeAttribute('aria-disabled');
      btn.title = btn.dataset['correlateLabel'] ?? btn.title;
    }
  }

  private setupCorrelateOverlayHover(
    overlayId: string,
    elementId: string,
    anchorId: string,
    btn: HTMLButtonElement,
    eventBus: any,
    elementRegistry: any
  ): void {
    const HIDE_DELAY = 150;

    const showOverlay = () => {
      const data = this.correlateOverlayData.get(overlayId);
      if (!data) return;
      if (data.hideTimer) {
        clearTimeout(data.hideTimer);
        data.hideTimer = null;
      }
      btn.classList.remove('bpmn-correlate-overlay--hidden');
    };

    const hideOverlay = () => {
      const data = this.correlateOverlayData.get(overlayId);
      if (!data) return;
      if (data.hideTimer) clearTimeout(data.hideTimer);
      data.hideTimer = setTimeout(() => {
        btn.classList.add('bpmn-correlate-overlay--hidden');
        data.hideTimer = null;
      }, HIDE_DELAY);
    };

    const onElementHover = (event: any) => {
      const hoveredId = event.element?.id;
      if (hoveredId === elementId || hoveredId === anchorId) {
        showOverlay();
      }
    };

    const onElementOut = (event: any) => {
      const leftId = event.element?.id;
      if (leftId === elementId || leftId === anchorId) {
        hideOverlay();
      }
    };

    const onButtonEnter = () => showOverlay();
    const onButtonLeave = () => hideOverlay();

    const onButtonFocus = () => showOverlay();
    const onButtonBlur = () => hideOverlay();

    eventBus.on('element.hover', onElementHover);
    eventBus.on('element.out', onElementOut);
    btn.addEventListener('mouseenter', onButtonEnter);
    btn.addEventListener('mouseleave', onButtonLeave);
    btn.addEventListener('focus', onButtonFocus);
    btn.addEventListener('blur', onButtonBlur);

    this.correlateHoverListeners.push(() => {
      eventBus.off('element.hover', onElementHover);
      eventBus.off('element.out', onElementOut);
      btn.removeEventListener('mouseenter', onButtonEnter);
      btn.removeEventListener('mouseleave', onButtonLeave);
      btn.removeEventListener('focus', onButtonFocus);
      btn.removeEventListener('blur', onButtonBlur);
      const data = this.correlateOverlayData.get(overlayId);
      if (data?.hideTimer) {
        clearTimeout(data.hideTimer);
        data.hideTimer = null;
      }
    });
  }

  private correlateOverlayPosition(
    elementType: string,
    boundaryIndex: number
  ): { top: number; right: number } {
    const BTN = 24;
    const GAP = 4;

    if (elementType === 'bpmn:BoundaryEvent') {
      return { top: -BTN, right: boundaryIndex * (BTN + GAP) };
    }

    return { top: -BTN, right: 0 };
  }

  clearCorrelateOverlays(): void {
    for (const data of this.correlateOverlayData.values()) {
      if (data.hideTimer) {
        clearTimeout(data.hideTimer);
        data.hideTimer = null;
      }
    }

    for (const cleanup of this.correlateHoverListeners) {
      cleanup();
    }
    this.correlateHoverListeners = [];

    for (const id of this.correlateOverlayIds) {
      try { this.overlays?.remove(id); } catch (_) {}
    }

    this.correlateOverlayIds = [];
    this.correlateOverlayData.clear();
  }
}
