import { Injectable, signal } from '@angular/core';
import { UtilityType } from '../models';

export type ClosingApprovalStage = 'pending' | 'analyst_reviewed' | 'manager_approved';

export interface ClosingApprovalRecord {
  readonly utilityType: UtilityType;
  readonly month: string;
  readonly stage: ClosingApprovalStage;
  readonly analystReviewedBy: string | null;
  readonly analystReviewedAt: string | null;
  readonly managerApprovedBy: string | null;
  readonly managerApprovedAt: string | null;
}

const STORAGE_KEY = 'rateio_closing_approvals_v1';

function makeKey(utilityType: UtilityType, month: string): string {
  return `${utilityType}:${month}`;
}

export function createEmptyApproval(utilityType: UtilityType, month: string): ClosingApprovalRecord {
  return Object.freeze({
    utilityType,
    month,
    stage: 'pending' as ClosingApprovalStage,
    analystReviewedBy: null,
    analystReviewedAt: null,
    managerApprovedBy: null,
    managerApprovedAt: null
  });
}

@Injectable({
  providedIn: 'root'
})
export class ClosingApprovalService {
  private readonly _records = signal<Record<string, ClosingApprovalRecord>>(this.loadInitial());
  readonly records = this._records.asReadonly();

  private loadInitial(): Record<string, ClosingApprovalRecord> {
    if (typeof localStorage === 'undefined') return {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  private persist(next: Record<string, ClosingApprovalRecord>): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignora erro de quota
    }
  }

  get(utilityType: UtilityType, month: string): ClosingApprovalRecord {
    return this._records()[makeKey(utilityType, month)] ?? createEmptyApproval(utilityType, month);
  }

  markAnalystReviewed(utilityType: UtilityType, month: string, actor: string): ClosingApprovalRecord {
    const now = new Date().toISOString();
    const current = this.get(utilityType, month);
    const updated: ClosingApprovalRecord = Object.freeze({
      ...current,
      utilityType,
      month,
      stage: current.stage === 'manager_approved' ? 'manager_approved' : 'analyst_reviewed',
      analystReviewedBy: actor || 'analista',
      analystReviewedAt: now
    });
    const next = { ...this._records(), [makeKey(utilityType, month)]: updated };
    this._records.set(next);
    this.persist(next);
    return updated;
  }

  markManagerApproved(utilityType: UtilityType, month: string, actor: string): ClosingApprovalRecord {
    const now = new Date().toISOString();
    const current = this.get(utilityType, month);
    const safeActor = actor || 'gerencia';
    const updated: ClosingApprovalRecord = Object.freeze({
      ...current,
      utilityType,
      month,
      stage: 'manager_approved',
      analystReviewedBy: current.analystReviewedBy ?? safeActor,
      analystReviewedAt: current.analystReviewedAt ?? now,
      managerApprovedBy: safeActor,
      managerApprovedAt: now
    });
    const next = { ...this._records(), [makeKey(utilityType, month)]: updated };
    this._records.set(next);
    this.persist(next);
    return updated;
  }

  reset(utilityType: UtilityType, month: string): ClosingApprovalRecord {
    const empty = createEmptyApproval(utilityType, month);
    const next = { ...this._records() };
    delete next[makeKey(utilityType, month)];
    this._records.set(next);
    this.persist(next);
    return empty;
  }
}
