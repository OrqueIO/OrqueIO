import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { from, of } from 'rxjs';
import { catchError, map, mergeMap, toArray } from 'rxjs/operators';

import { TranslatePipe } from '../../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../../i18n/translate.service';
import { NotificationsService } from '../../../../../services/notifications.service';
import { HistoryCleanupService, DefinitionKind, SiblingDefinition } from '../../history-cleanup.service';
import { NormalizedItem } from '../cleanable-data-card';

type TtlMode = 'clear' | 'update';

type SaveErr = { status: number; error?: { type?: string; message?: string } };

@Component({
  selector: 'app-ttl-edit-dialog',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  templateUrl: './ttl-edit-dialog.html',
  styleUrl: './ttl-edit-dialog.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class TtlEditDialogComponent implements OnInit, AfterViewInit, OnDestroy {
  private svc = inject(HistoryCleanupService);
  private cdr = inject(ChangeDetectorRef);
  private translateSvc = inject(TranslateService);
  private notificationsSvc = inject(NotificationsService);
  private destroyRef = inject(DestroyRef);
  private el = inject(ElementRef);

  @Input({ required: true }) item!: NormalizedItem;
  @Input() triggerEl: HTMLElement | null = null;

  @Output() closed = new EventEmitter<void>();
  @Output() saved = new EventEmitter<void>();

  @ViewChild('closeBtn') closeBtnRef!: ElementRef<HTMLButtonElement>;

  mode: TtlMode = 'update';
  daysStr = '';
  touched = false;
  saving = false;
  saveError = '';
  saveErrorDetail = '';
  saveForbidden = false;
  pasteError = '';
  versions: SiblingDefinition[] = [];
  applyToAll = false;
  private pendingReload = false;
  private pasteErrorTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.mode = 'update';
    this.daysStr = this.item.ttl !== null ? String(this.item.ttl) : '';

    this.translateSvc.currentLang$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.cdr.markForCheck());

    if (this.item.kind !== 'batch' && this.item.key) {
      this.svc.getSiblingDefinitions(
        this.item.kind as DefinitionKind,
        this.item.key,
        this.item.tenantId
      ).pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: defs => { this.versions = defs; this.cdr.markForCheck(); },
        error: ()   => { this.versions = [];   this.cdr.markForCheck(); }
      });
    }
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.closeBtnRef?.nativeElement?.focus());
  }

  ngOnDestroy(): void {
    this.triggerEl?.focus();
    this.clearPasteErrorTimer();
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (!this.saving) this.close();
  }

  onBackdropClick(event: MouseEvent): void {
    if ((event.target as HTMLElement).classList.contains('ttl-backdrop') && !this.saving) {
      this.close();
    }
  }

  close(): void {
    if (this.pendingReload) {
      this.saved.emit();
    }
    this.closed.emit();
  }

  get showApplyToAll(): boolean {
    return this.versions.length > 1;
  }

  get applyToAllLabel(): string {
    return this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.applyToAll', {
      n: String(this.versions.length),
      name: this.item.name
    });
  }

  get applyToAllHint(): string {
    if (this.versions.length < 2) return '';
    const min = this.versions[0].version;
    const max = this.versions[this.versions.length - 1].version;
    return this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.applyToAllHint', {
      min: String(min),
      max: String(max),
      v: String(this.item.version)
    });
  }

  onApplyToAllChange(event: Event): void {
    this.applyToAll = (event.target as HTMLInputElement).checked;
    this.cdr.markForCheck();
  }

  get clearDisabled(): boolean {
    return this.item.ttl === null || this.svc.enforceHistoryTimeToLive;
  }

  get enforceRequired(): boolean {
    return this.svc.enforceHistoryTimeToLive;
  }

  get noChanges(): boolean {
    return this.isValid && this.isUnchanged;
  }

  onModeChange(mode: TtlMode): void {
    if (mode === 'clear' && this.clearDisabled) return;
    this.mode = mode;
    this.touched = false;
    this.saveError = '';
    this.saveErrorDetail = '';
    if (mode === 'update' && this.daysStr === '' && this.item.ttl !== null) {
      this.daysStr = String(this.item.ttl);
    }
    this.cdr.markForCheck();
    if (mode === 'update') {
      setTimeout(() => {
        (this.el.nativeElement as HTMLElement)
          .querySelector<HTMLInputElement>('#ttl-days')?.focus();
      });
    }
  }

  private static readonly BLOCKED_KEYS = new Set(['.', ',', 'e', 'E', '+', '-']);

  onDaysKeydown(event: KeyboardEvent): void {
    if (TtlEditDialogComponent.BLOCKED_KEYS.has(event.key)) {
      event.preventDefault();
    }
  }

  onDaysPaste(event: ClipboardEvent): void {
    const raw = event.clipboardData?.getData('text') ?? '';
    const trimmed = raw.trim();
    event.preventDefault();
    if (/^\d+$/.test(trimmed)) {
      const input = event.target as HTMLInputElement;
      const start = input.selectionStart ?? input.value.length;
      const end   = input.selectionEnd   ?? input.value.length;
      this.daysStr = input.value.slice(0, start) + trimmed + input.value.slice(end);
      this.pasteError = '';
      this.clearPasteErrorTimer();
    } else {
      this.pasteError = this.translateSvc.instant('cockpit.historyCleanup.ttl.validation.pasteOnlyDigits');
      this.clearPasteErrorTimer();
      this.pasteErrorTimer = setTimeout(() => {
        this.pasteError = '';
        this.cdr.markForCheck();
      }, 4000);
    }
    this.cdr.markForCheck();
  }

  private clearPasteErrorTimer(): void {
    if (this.pasteErrorTimer !== null) {
      clearTimeout(this.pasteErrorTimer);
      this.pasteErrorTimer = null;
    }
  }

  onDaysInput(event: Event): void {
    this.daysStr = (event.target as HTMLInputElement).value;
    this.pasteError = '';
    this.saveError = '';
    this.saveErrorDetail = '';
    this.clearPasteErrorTimer();
    this.cdr.markForCheck();
  }

  onDaysBlur(): void {
    this.touched = true;
    this.cdr.markForCheck();
  }

  get validationError(): string {
    if (this.mode !== 'update') return '';
    const val = this.daysStr.trim();
    if (val === '') {
      return this.translateSvc.instant('cockpit.historyCleanup.ttl.validation.required');
    }
    if (/^-\d+$/.test(val)) {
      return this.translateSvc.instant('cockpit.historyCleanup.ttl.validation.nonNegative');
    }
    if (!/^\d+$/.test(val)) {
      return this.translateSvc.instant('cockpit.historyCleanup.ttl.validation.integer');
    }
    return '';
  }

  get isValid(): boolean {
    return this.mode === 'clear' || this.validationError === '';
  }

  get parsedDays(): number | null {
    if (this.mode === 'clear') return null;
    const val = this.daysStr.trim();
    if (!/^\d+$/.test(val)) return null;
    return parseInt(val, 10);
  }

  get isUnchanged(): boolean {
    if (this.applyToAll && this.showApplyToAll) {
      const target = this.mode === 'clear' ? null : this.parsedDays;
      return this.versions.every(v => v.historyTimeToLive === target);
    }
    if (this.mode === 'clear') return this.item.ttl === null;
    const n = this.parsedDays;
    return n !== null && n === this.item.ttl;
  }

  get saveDisabled(): boolean {
    if (this.saving) return true;
    if (this.mode === 'clear' && this.clearDisabled) return true;
    return !this.isValid || this.isUnchanged;
  }

  get showError(): boolean {
    return this.touched && this.mode === 'update' && this.validationError !== '';
  }

  get subtitle(): string {
    return `${this.item.name} · ${this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.versionLabel')} ${this.item.version}`;
  }

  get noteText(): string {
    return this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.note');
  }

  private static isNullRefusal(err: SaveErr): boolean {
    return err.status === 400 && (
      err.error?.type === 'NotAllowedException' ||
      (err.error?.message ?? '').includes('Null historyTimeToLive')
    );
  }

  save(): void {
    this.touched = true;
    if (this.saveDisabled) {
      this.cdr.markForCheck();
      return;
    }
    if (this.applyToAll && this.showApplyToAll) {
      this.saveBulk();
    } else {
      this.saveSingle();
    }
  }

  private saveSingle(): void {
    this.saving = true;
    this.saveError = '';
    this.saveErrorDetail = '';
    this.saveForbidden = false;
    this.cdr.markForCheck();

    this.svc.updateHistoryTimeToLive(
      this.item.kind as DefinitionKind,
      this.item.definitionId,
      this.parsedDays
    ).pipe(takeUntilDestroyed(this.destroyRef))
     .subscribe({
       next: () => {
         this.saving = false;
         this.saved.emit();
         this.closed.emit();
       },
       error: (err: SaveErr) => {
         this.saving = false;
         if (err.status === 403) {
           this.saveForbidden = true;
         } else if (TtlEditDialogComponent.isNullRefusal(err)) {
           this.svc.enforceHistoryTimeToLive = true;
           this.mode = 'update';
         } else {
           this.saveError = this.translateSvc.instant('cockpit.historyCleanup.ttl.errorGenericSave');
           this.saveErrorDetail = err.error?.message ?? '';
         }
         this.cdr.markForCheck();
       }
     });
  }

  private saveBulk(): void {
    this.saving = true;
    this.saveError = '';
    this.saveErrorDetail = '';
    this.saveForbidden = false;
    this.pendingReload = false;
    this.cdr.markForCheck();

    const targetDays = this.parsedDays;
    const kind = this.item.kind as DefinitionKind;

    from(this.versions).pipe(
      mergeMap(def =>
        this.svc.updateHistoryTimeToLive(kind, def.id, targetDays).pipe(
          map(() => ({ def, ok: true as const })),
          catchError((e: SaveErr) =>
            of({ def, ok: false as const, msg: e.error?.message ?? '', isNullRefusal: TtlEditDialogComponent.isNullRefusal(e), is403: e.status === 403 })
          )
        ),
        3
      ),
      toArray(),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(results => {
      const okCount = results.filter(r => r.ok).length;
      const failed = results.filter(r => !r.ok) as { def: SiblingDefinition; ok: false; msg: string; isNullRefusal: boolean; is403: boolean }[];

      this.saving = false;

      if (failed.length === 0) {
        const msg = this.translateSvc.instant('cockpit.historyCleanup.ttl.bulkSuccess', {
          n: String(okCount)
        });
        this.notificationsSvc.addSuccess(msg);
        this.saved.emit();
        this.closed.emit();
      } else if (failed.some(r => r.isNullRefusal)) {
        this.svc.enforceHistoryTimeToLive = true;
        this.mode = 'update';
        this.pendingReload = okCount > 0;
        this.cdr.markForCheck();
      } else if (failed.some(r => r.is403)) {
        this.saveForbidden = true;
        this.pendingReload = okCount > 0;
        this.cdr.markForCheck();
      } else {
        const failedVersions = failed.map(r => `v${r.def.version}`).join(', ');
        this.saveError = this.translateSvc.instant('cockpit.historyCleanup.ttl.partialError', {
          ok: String(okCount),
          n: String(this.versions.length),
          failed: failedVersions
        });
        this.saveErrorDetail = failed[0].msg;
        this.pendingReload = okCount > 0;
        this.cdr.markForCheck();
      }
    });
  }
}
