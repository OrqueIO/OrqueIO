import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, HostListener, ViewChild,
  computed, inject, input, output, signal
} from '@angular/core';
import { FontAwesomeModule } from '@fortawesome/angular-fontawesome';
import { faCheck, faChevronDown, faProjectDiagram, faSearch } from '@fortawesome/free-solid-svg-icons';
import { TranslatePipe } from '../../../../i18n/translate.pipe';
import { ProcessDefinition } from '../../../../services/process-definition.service';
import {
  MigrationProcessFilter, MigrationProcessOption, filterProcessOptions, highlightParts
} from './migration-definition-picker.utils';

/**
 * Step 1 selector of one side of the migration (SOURCE or TARGET): a searchable process list
 * and a version list. Display only: the selection is emitted to the wizard, which keeps the
 * existing loading, validation and plan generation logic.
 */
@Component({
  selector: 'app-migration-definition-picker',
  standalone: true,
  imports: [FontAwesomeModule, TranslatePipe],
  templateUrl: './migration-definition-picker.component.html',
  styleUrl: './migration-definition-picker.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class MigrationDefinitionPickerComponent {
  private host = inject(ElementRef<HTMLElement>);
  private cdr = inject(ChangeDetectorRef);

  readonly side = input.required<'source' | 'target'>();
  readonly processes = input<MigrationProcessOption[]>([]);
  readonly selectedKey = input<string>('');
  /** Versions of the selected process, most recent first (as computed by the wizard). */
  readonly versions = input<ProcessDefinition[]>([]);
  readonly selectedVersion = input<number | null>(null);
  /** Source process key, for the "Same as source" filter of the target list. */
  readonly sourceKey = input<string>('');

  readonly keyChange = output<string>();
  readonly versionChange = output<number>();

  readonly faCheck = faCheck;
  readonly faChevronDown = faChevronDown;
  readonly faProcess = faProjectDiagram;
  readonly faSearch = faSearch;

  readonly processOpen = signal(false);
  readonly query = signal('');
  readonly filter = signal<MigrationProcessFilter>('all');
  readonly activeIndex = signal(-1);

  readonly versionOpen = signal(false);
  readonly versionActiveIndex = signal(-1);

  @ViewChild('processTrigger') private processTrigger?: ElementRef<HTMLButtonElement>;
  @ViewChild('versionTrigger') private versionTrigger?: ElementRef<HTMLButtonElement>;

  /** The search field is focused as soon as the list is rendered. */
  @ViewChild('searchInput') set searchInput(ref: ElementRef<HTMLInputElement> | undefined) {
    ref?.nativeElement.focus();
  }

  readonly keyId = computed(() => `${this.side()}Key`);
  readonly versionId = computed(() => `${this.side()}Version`);
  readonly listboxId = computed(() => `${this.side()}-process-listbox`);
  readonly versionListboxId = computed(() => `${this.side()}-version-listbox`);

  readonly selectedProcess = computed(() =>
    this.processes().find(p => p.key === this.selectedKey()) ?? null);

  readonly filteredProcesses = computed(() =>
    filterProcessOptions(this.processes(), this.query(), this.filter(), this.sourceKey()));

  readonly activeOptionId = computed(() => {
    const index = this.activeIndex();
    return this.processOpen() && index >= 0 && index < this.filteredProcesses().length
      ? this.processOptionId(index) : null;
  });

  readonly latestVersion = computed(() => this.versions()[0]?.version ?? null);

  readonly versionDisabled = computed(() => !this.selectedKey() || this.versions().length === 0);

  readonly activeVersionOptionId = computed(() => {
    const index = this.versionActiveIndex();
    return this.versionOpen() && index >= 0 && index < this.versions().length
      ? this.versionOptionId(index) : null;
  });

  processOptionId(index: number): string {
    return `${this.side()}-process-option-${index}`;
  }

  versionOptionId(index: number): string {
    return `${this.side()}-version-option-${index}`;
  }

  nameParts(name: string) {
    return highlightParts(name, this.query());
  }

  // ── Process list ──────────────────────────────────────────────────────────

  toggleProcessList(): void {
    if (this.processOpen()) {
      this.closeProcessList(true);
    } else {
      this.openProcessList();
    }
  }

  openProcessList(): void {
    this.closeVersionList(false);
    this.query.set('');
    this.filter.set('all');
    this.processOpen.set(true);
    this.resetActiveIndex();
  }

  closeProcessList(focusTrigger: boolean): void {
    if (!this.processOpen()) return;
    this.processOpen.set(false);
    this.activeIndex.set(-1);
    if (focusTrigger) {
      this.processTrigger?.nativeElement.focus();
    }
  }

  onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      this.openProcessList();
    }
  }

  onQueryInput(value: string): void {
    this.query.set(value);
    this.activeIndex.set(this.filteredProcesses().length > 0 ? 0 : -1);
  }

  setFilter(filter: MigrationProcessFilter): void {
    this.filter.set(filter);
    this.resetActiveIndex();
  }

  onSearchKeydown(event: KeyboardEvent): void {
    const count = this.filteredProcesses().length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (count > 0) this.moveActive(Math.min(count - 1, this.activeIndex() + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (count > 0) this.moveActive(Math.max(0, this.activeIndex() - 1));
        break;
      case 'Enter': {
        event.preventDefault();
        const option = this.filteredProcesses()[this.activeIndex()];
        if (option) this.selectProcess(option);
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.closeProcessList(true);
        break;
    }
  }

  selectProcess(option: MigrationProcessOption): void {
    this.closeProcessList(true);
    if (option.key !== this.selectedKey()) {
      this.keyChange.emit(option.key);
    }
  }

  // ── Version list ──────────────────────────────────────────────────────────

  toggleVersionList(): void {
    if (this.versionOpen()) {
      this.closeVersionList(true);
    } else {
      this.openVersionList();
    }
  }

  private openVersionList(): void {
    if (this.versionDisabled()) return;
    this.closeProcessList(false);
    const selected = this.versions().findIndex(v => v.version === this.selectedVersion());
    this.versionActiveIndex.set(selected >= 0 ? selected : 0);
    this.versionOpen.set(true);
  }

  closeVersionList(focusTrigger: boolean): void {
    if (!this.versionOpen()) return;
    this.versionOpen.set(false);
    this.versionActiveIndex.set(-1);
    if (focusTrigger) {
      this.versionTrigger?.nativeElement.focus();
    }
  }

  onVersionKeydown(event: KeyboardEvent): void {
    const count = this.versions().length;
    if (!this.versionOpen()) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.openVersionList();
      }
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.moveVersionActive(Math.min(count - 1, this.versionActiveIndex() + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.moveVersionActive(Math.max(0, this.versionActiveIndex() - 1));
        break;
      case 'Home':
        event.preventDefault();
        this.moveVersionActive(0);
        break;
      case 'End':
        event.preventDefault();
        this.moveVersionActive(count - 1);
        break;
      case 'Enter':
      case ' ': {
        event.preventDefault();
        const def = this.versions()[this.versionActiveIndex()];
        if (def) this.selectVersion(def.version);
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.closeVersionList(true);
        break;
      case 'Tab':
        this.closeVersionList(false);
        break;
    }
  }

  selectVersion(version: number): void {
    this.closeVersionList(true);
    if (version !== this.selectedVersion()) {
      this.versionChange.emit(version);
    }
  }

  // ── Closing from outside ──────────────────────────────────────────────────

  /** Focus leaving the process list (Tab past its last element, click elsewhere) closes it. */
  onProcessFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget as Node | null;
    if (next && this.host.nativeElement.contains(next)) return;
    // No new focus target: the click landed on a non-focusable area, so the focus goes back to the trigger.
    this.closeProcessList(!next);
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.processOpen() && !this.versionOpen()) return;
    if (this.host.nativeElement.contains(event.target as Node)) return;
    const active = document.activeElement;
    const focusTrigger = !active || active === document.body || this.host.nativeElement.contains(active);
    this.closeProcessList(focusTrigger);
    this.closeVersionList(focusTrigger);
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private resetActiveIndex(): void {
    const options = this.filteredProcesses();
    const selected = options.findIndex(p => p.key === this.selectedKey());
    this.activeIndex.set(selected >= 0 ? selected : (options.length > 0 ? 0 : -1));
    this.scrollIntoView(this.activeOptionId());
  }

  private moveActive(index: number): void {
    this.activeIndex.set(index);
    this.scrollIntoView(this.processOptionId(index));
  }

  private moveVersionActive(index: number): void {
    this.versionActiveIndex.set(index);
    this.scrollIntoView(this.versionOptionId(index));
  }

  private scrollIntoView(id: string | null): void {
    if (!id) return;
    this.cdr.detectChanges();
    const element = this.host.nativeElement.querySelector(`#${id}`) as HTMLElement | null;
    element?.scrollIntoView?.({ block: 'nearest' });
  }
}
