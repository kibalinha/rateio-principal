import { Injectable, signal } from '@angular/core';
import { UtilityType } from '../models';

export type AuditLogAction =
  | 'reading_change'
  | 'justify'
  | 'anomaly_confirm'
  | 'exclude_toggle'
  | 'hide_tech_toggle'
  | 'threshold_change'
  | 'evidence_rule_change'
  | 'analyst_review'
  | 'manager_approve'
  | 'freeze_month'
  | 'unfreeze_month';

export interface AuditLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly actor: string;
  readonly action: AuditLogAction;
  readonly utilityType: UtilityType;
  readonly month: string;
  readonly storeId?: string;
  readonly luc?: string;
  readonly field?: string;
  readonly previousValue?: unknown;
  readonly newValue?: unknown;
  readonly reason?: string;
}

const AUDIT_LOG_STORAGE_KEY = 'rateio_audit_log_v1';
const MAX_AUDIT_ENTRIES = 500;

function makeAuditId(): string {
  return `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

@Injectable({
  providedIn: 'root'
})
export class AuditLogService {
  private readonly _entries = signal<readonly AuditLogEntry[]>(this.loadInitial());
  readonly entries = this._entries.asReadonly();

  private loadInitial(): readonly AuditLogEntry[] {
    if (typeof localStorage === 'undefined') return [];
    try {
      const raw = localStorage.getItem(AUDIT_LOG_STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? Object.freeze(parsed.slice(-MAX_AUDIT_ENTRIES)) : [];
    } catch {
      return [];
    }
  }

  private persist(entries: readonly AuditLogEntry[]): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(AUDIT_LOG_STORAGE_KEY, JSON.stringify(entries));
    } catch {
      // Ignora erro de quota sem quebrar fluxo operacional
    }
  }

  record(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const immutableEntry: AuditLogEntry = Object.freeze({
      ...entry,
      id: makeAuditId(),
      timestamp: new Date().toISOString()
    });
    const next = Object.freeze([...this._entries(), immutableEntry].slice(-MAX_AUDIT_ENTRIES));
    this._entries.set(next);
    this.persist(next);
    return immutableEntry;
  }

  getByMonth(utilityType: UtilityType, month: string): readonly AuditLogEntry[] {
    return this._entries().filter(e => e.utilityType === utilityType && e.month === month);
  }

  getByStore(storeId: string): readonly AuditLogEntry[] {
    return this._entries().filter(e => e.storeId === storeId);
  }
}
