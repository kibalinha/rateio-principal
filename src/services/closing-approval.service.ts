import { Injectable, inject, signal } from '@angular/core';
import { UtilityType } from '../models';
import { SupabaseService } from './supabase.service';

export type ClosingApprovalStage = 'pending' | 'analyst_reviewed' | 'manager_approved';

export interface ClosingApprovalRecord {
  readonly utilityType: UtilityType;
  readonly month: string;
  readonly stage: ClosingApprovalStage;
  readonly analystReviewedBy: string | null;
  readonly analystReviewedAt: string | null;
  readonly managerApprovedBy: string | null;
  readonly managerApprovedAt: string | null;
  readonly updatedAt?: string;
}

const STORAGE_KEY = 'rateio_closing_approvals_v1';

const STAGE_RANK: Record<ClosingApprovalStage, number> = {
  pending: 0,
  analyst_reviewed: 1,
  manager_approved: 2
};

function makeKey(utilityType: UtilityType, month: string): string {
  return `${utilityType}:${month}`;
}

function getTimestampMs(value?: string | null): number {
  if (!value) return -1;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -1;
}

function toRemoteApproval(record: ClosingApprovalRecord): Record<string, unknown> {
  return {
    id: makeKey(record.utilityType, record.month),
    utility_type: record.utilityType,
    month: record.month,
    stage: record.stage,
    analyst_reviewed_by: record.analystReviewedBy,
    analyst_reviewed_at: record.analystReviewedAt,
    manager_approved_by: record.managerApprovedBy,
    manager_approved_at: record.managerApprovedAt,
    updated_at: record.updatedAt ?? record.managerApprovedAt ?? record.analystReviewedAt ?? new Date().toISOString()
  };
}

function fromRemoteApproval(raw: unknown): ClosingApprovalRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const rawUtility = row['utility_type'] ?? row['utilityType'];
  const utilityType = rawUtility === 'luz' || rawUtility === 'agua' || rawUtility === 'gas' ? rawUtility : null;
  const month = typeof row['month'] === 'string' && row['month'].trim() ? row['month'] : null;
  const rawStage = row['stage'];
  const stage: ClosingApprovalStage =
    rawStage === 'analyst_reviewed' || rawStage === 'manager_approved' ? rawStage : 'pending';

  if (!utilityType || !month) return null;

  const analystReviewedBy = (row['analyst_reviewed_by'] ?? row['analystReviewedBy'] ?? null) as string | null;
  const analystReviewedAt = (row['analyst_reviewed_at'] ?? row['analystReviewedAt'] ?? null) as string | null;
  const managerApprovedBy = (row['manager_approved_by'] ?? row['managerApprovedBy'] ?? null) as string | null;
  const managerApprovedAt = (row['manager_approved_at'] ?? row['managerApprovedAt'] ?? null) as string | null;
  const rawUpdatedAt = row['updated_at'] ?? row['updatedAt'];
  const updatedAt = typeof rawUpdatedAt === 'string' && rawUpdatedAt.trim() ? rawUpdatedAt : undefined;

  return Object.freeze({
    utilityType,
    month,
    stage,
    analystReviewedBy: typeof analystReviewedBy === 'string' ? analystReviewedBy : null,
    analystReviewedAt: typeof analystReviewedAt === 'string' ? analystReviewedAt : null,
    managerApprovedBy: typeof managerApprovedBy === 'string' ? managerApprovedBy : null,
    managerApprovedAt: typeof managerApprovedAt === 'string' ? managerApprovedAt : null,
    ...(updatedAt ? { updatedAt } : {})
  });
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
  private supabase: SupabaseService | null = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return null;
    }
  })();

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
      analystReviewedAt: now,
      updatedAt: now
    });
    const next = { ...this._records(), [makeKey(utilityType, month)]: updated };
    this._records.set(next);
    this.persist(next);

    if (this.supabase) {
      Promise.resolve(this.supabase.upsertClosingApproval(toRemoteApproval(updated))).catch(() => false);
    }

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
      managerApprovedAt: now,
      updatedAt: now
    });
    const next = { ...this._records(), [makeKey(utilityType, month)]: updated };
    this._records.set(next);
    this.persist(next);

    if (this.supabase) {
      Promise.resolve(this.supabase.upsertClosingApproval(toRemoteApproval(updated))).catch(() => false);
    }

    return updated;
  }

  reset(utilityType: UtilityType, month: string): ClosingApprovalRecord {
    const now = new Date().toISOString();
    const tombstone: ClosingApprovalRecord = Object.freeze({
      ...createEmptyApproval(utilityType, month),
      updatedAt: now
    });
    const next = { ...this._records(), [makeKey(utilityType, month)]: tombstone };
    this._records.set(next);
    this.persist(next);

    if (this.supabase) {
      Promise.resolve(this.supabase.upsertClosingApproval(toRemoteApproval(tombstone))).catch(() => false);
    }

    return tombstone;
  }

  async syncFromCloud(): Promise<boolean> {
    if (!this.supabase) return false;
    try {
      const rows = await this.supabase.fetchClosingApprovals();
      if (!rows) return false;

      const next: Record<string, ClosingApprovalRecord> = { ...this._records() };
      for (const raw of rows) {
        const remote = fromRemoteApproval(raw);
        if (!remote) continue;

        const key = makeKey(remote.utilityType, remote.month);
        const local = next[key];
        if (!local) {
          next[key] = remote;
          continue;
        }

        const localTs = getTimestampMs(local.updatedAt ?? local.managerApprovedAt ?? local.analystReviewedAt);
        const remoteTs = getTimestampMs(remote.updatedAt ?? remote.managerApprovedAt ?? remote.analystReviewedAt);
        if (remoteTs > localTs || (remoteTs === localTs && STAGE_RANK[remote.stage] >= STAGE_RANK[local.stage])) {
          next[key] = remote;
        }
      }

      this._records.set(next);
      this.persist(next);
      return true;
    } catch {
      return false;
    }
  }
}
