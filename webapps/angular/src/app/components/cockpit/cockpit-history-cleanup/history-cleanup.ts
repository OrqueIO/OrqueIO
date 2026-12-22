import { Component, OnInit, OnDestroy, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { CockpitHeaderComponent, BreadcrumbItem } from '../../../shared/cockpit-header/cockpit-header';
import { COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS } from '../../../shared/cockpit-menu';
import { NavMenuService } from '../../../services/nav-menu.service';
import { TranslatePipe } from '../../../i18n/translate.pipe';
import { CleanableDataCardComponent } from './cleanable-data-card/cleanable-data-card';
import { CleanupStatusCardComponent } from './cleanup-status-card/cleanup-status-card';
import { RemovedDataCardComponent } from './removed-data-card/removed-data-card';

@Component({
  selector: 'app-history-cleanup',
  standalone: true,
  imports: [CommonModule, CockpitHeaderComponent, TranslatePipe, CleanableDataCardComponent, CleanupStatusCardComponent, RemovedDataCardComponent],
  templateUrl: './history-cleanup.html',
  styleUrl: './history-cleanup.css',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class HistoryCleanupComponent implements OnInit, OnDestroy {
  private navMenuService = inject(NavMenuService);

  breadcrumbs: BreadcrumbItem[] = [
    { translateKey: 'cockpit.menu.dashboard', route: '/cockpit' },
    { translateKey: 'cockpit.menu.historyCleanup' }
  ];

  cleanableDataReloadToken = 0;

  ngOnInit(): void {
    this.navMenuService.setMenuItems(COCKPIT_MENU_ITEMS, COCKPIT_MORE_MENU_ITEMS);
  }

  ngOnDestroy(): void {
    this.navMenuService.clearMenuItems();
  }

  onCleanableDataReload(): void {
    this.cleanableDataReloadToken++;
  }
}
