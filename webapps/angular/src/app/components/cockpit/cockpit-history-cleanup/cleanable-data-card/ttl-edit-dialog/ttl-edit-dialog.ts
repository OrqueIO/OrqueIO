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

import { TranslatePipe } from '../../../../../i18n/translate.pipe';
import { TranslateService } from '../../../../../i18n/translate.service';
import { HistoryCleanupService, DefinitionKind } from '../../history-cleanup.service';
import { NormalizedItem } from '../cleanable-data-card';

type TtlMode = 'clear' | 'update';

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
  private destroyRef = inject(DestroyRef);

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

  ngOnInit(): void {
    this.mode = this.item.ttl !== null ? 'update' : 'clear';
    this.daysStr = this.item.ttl !== null ? String(this.item.ttl) : '';
  }

  ngAfterViewInit(): void {
    setTimeout(() => this.closeBtnRef?.nativeElement?.focus());
  }

  ngOnDestroy(): void {
    this.triggerEl?.focus();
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
    this.closed.emit();
  }

  onModeChange(mode: TtlMode): void {
    this.mode = mode;
    if (mode === 'update' && this.daysStr === '' && this.item.ttl !== null) {
      this.daysStr = String(this.item.ttl);
    }
    this.cdr.markForCheck();
  }

  onDaysInput(event: Event): void {
    this.daysStr = (event.target as HTMLInputElement).value;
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
    if (this.mode === 'clear') return this.item.ttl === null;
    const n = this.parsedDays;
    return n !== null && n === this.item.ttl;
  }

  get saveDisabled(): boolean {
    return this.saving || !this.isValid || this.isUnchanged;
  }

  get showError(): boolean {
    return this.touched && this.mode === 'update' && this.validationError !== '';
  }

  get subtitle(): string {
    return `${this.item.name} · ${this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.versionLabel')} ${this.item.version}`;
  }

  get noteText(): string {
    if (this.item.finished > 0) {
      return this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.noteWithFinished', {
        finished: this.item.finished.toLocaleString(this.translateSvc.locale)
      });
    }
    return this.translateSvc.instant('cockpit.historyCleanup.ttl.dialog.noteNoFinished');
  }

  save(): void {
    this.touched = true;
    if (this.saveDisabled) {
      this.cdr.markForCheck();
      return;
    }
    this.saving = true;
    this.saveError = '';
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
       error: (err: { status: number; error?: { message?: string } }) => {
         this.saving = false;
         if (err.status === 403) {
           this.saveError = this.translateSvc.instant('cockpit.historyCleanup.ttl.error403');
         } else if (err.status === 405) {
           this.saveError = this.translateSvc.instant('cockpit.historyCleanup.ttl.error405');
         } else {
           this.saveError = err.error?.message
             || this.translateSvc.instant('cockpit.historyCleanup.ttl.errorGeneric');
         }
         this.cdr.markForCheck();
       }
     });
  }
}
