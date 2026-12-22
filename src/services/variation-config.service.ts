import { Injectable, inject, signal } from '@angular/core';
import { UtilityType } from '../models';
import { DEFAULT_HIGH_VARIATION_THRESHOLD_PCT } from './bill-table.helpers';
import { SupabaseService } from './supabase.service';

export interface UtilityVariationConfig {
  readonly thresholds: Record<UtilityType, number>;
  readonly requireEvidenceForHighVariation: boolean;
}

const STORAGE_KEY = 'rateio_variation_config_v1';
const UTILITY_TYPES: readonly UtilityType[] = ['luz', 'agua', 'gas'];

const DEFAULT_CONFIG: UtilityVariationConfig = {
  thresholds: {
    luz: DEFAULT_HIGH_VARIATION_THRESHOLD_PCT,
    agua: DEFAULT_HIGH_VARIATION_THRESHOLD_PCT,
    gas: DEFAULT_HIGH_VARIATION_THRESHOLD_PCT
  },
  requireEvidenceForHighVariation: false
};

function sanitizeThreshold(value: unknown, fallback = DEFAULT_HIGH_VARIATION_THRESHOLD_PCT): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(200, Math.max(5, Math.round(num)));
}

function getTimestampMs(value: unknown): number {
  if (typeof value !== 'string' || !value.trim()) return -1;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : -1;
}

@Injectable({
  providedIn: 'root'
})
export class VariationConfigService {
  private supabase: SupabaseService | null = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return null;
    }
  })();

  readonly config = signal<UtilityVariationConfig>(this.loadInitial());

  private loadInitial(): UtilityVariationConfig {
    if (typeof localStorage === 'undefined') return DEFAULT_CONFIG;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return DEFAULT_CONFIG;
      const parsed = JSON.parse(raw);
      return {
        thresholds: {
          luz: sanitizeThreshold(parsed?.thresholds?.luz),
          agua: sanitizeThreshold(parsed?.thresholds?.agua),
          gas: sanitizeThreshold(parsed?.thresholds?.gas)
        },
        requireEvidenceForHighVariation: Boolean(parsed?.requireEvidenceForHighVariation)
      };
    } catch {
      return DEFAULT_CONFIG;
    }
  }

  private persist(next: UtilityVariationConfig): void {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignora erro de quota
    }
  }

  getThreshold(utilityType: UtilityType): number {
    return this.config().thresholds[utilityType] ?? DEFAULT_HIGH_VARIATION_THRESHOLD_PCT;
  }

  setThreshold(utilityType: UtilityType, thresholdPct: number, updatedBy?: string): number {
    const clean = sanitizeThreshold(thresholdPct);
    const current = this.config();
    const next: UtilityVariationConfig = {
      ...current,
      thresholds: {
        ...current.thresholds,
        [utilityType]: clean
      }
    };
    this.config.set(next);
    this.persist(next);

    if (this.supabase) {
      Promise.resolve(
        this.supabase.upsertVariationConfig({
          utility_type: utilityType,
          threshold_pct: clean,
          require_evidence_for_high_variation: next.requireEvidenceForHighVariation,
          updated_by: updatedBy ?? null,
          updated_at: new Date().toISOString()
        })
      ).catch(() => false);
    }

    return clean;
  }

  setRequireEvidenceForHighVariation(required: boolean, updatedBy?: string): void {
    const next: UtilityVariationConfig = {
      ...this.config(),
      requireEvidenceForHighVariation: required
    };
    this.config.set(next);
    this.persist(next);

    if (this.supabase) {
      const now = new Date().toISOString();
      for (const utilityType of UTILITY_TYPES) {
        Promise.resolve(
          this.supabase.upsertVariationConfig({
            utility_type: utilityType,
            threshold_pct: next.thresholds[utilityType],
            require_evidence_for_high_variation: required,
            updated_by: updatedBy ?? null,
            updated_at: now
          })
        ).catch(() => false);
      }
    }
  }

  async syncFromCloud(): Promise<boolean> {
    if (!this.supabase) return false;
    try {
      const rows = await this.supabase.fetchVariationConfigs();
      if (!rows) return false;

      const current = this.config();
      const thresholds: Record<UtilityType, number> = { ...current.thresholds };
      let requireEvidenceForHighVariation = current.requireEvidenceForHighVariation;
      let latestEvidenceTs = -1;
      let hasEvidenceRow = false;

      for (const raw of rows) {
        if (!raw || typeof raw !== 'object') continue;
        const row = raw as Record<string, unknown>;
        const rawUtility = row['utility_type'] ?? row['utilityType'];
        if (rawUtility !== 'luz' && rawUtility !== 'agua' && rawUtility !== 'gas') continue;

        const rawThreshold = row['threshold_pct'] ?? row['thresholdPct'];
        if (rawThreshold !== undefined && rawThreshold !== null) {
          thresholds[rawUtility] = sanitizeThreshold(rawThreshold, thresholds[rawUtility]);
        }

        const hasReqField =
          'require_evidence_for_high_variation' in row || 'requireEvidenceForHighVariation' in row;
        if (hasReqField) {
          const reqVal = Boolean(
            'require_evidence_for_high_variation' in row
              ? row['require_evidence_for_high_variation']
              : row['requireEvidenceForHighVariation']
          );
          const rowTs = getTimestampMs(row['updated_at'] ?? row['updatedAt']);
          if (!hasEvidenceRow || rowTs > latestEvidenceTs || (rowTs === latestEvidenceTs && reqVal)) {
            requireEvidenceForHighVariation = reqVal;
            latestEvidenceTs = rowTs;
            hasEvidenceRow = true;
          }
        }
      }

      const next: UtilityVariationConfig = {
        thresholds,
        requireEvidenceForHighVariation
      };
      this.config.set(next);
      this.persist(next);
      return true;
    } catch {
      return false;
    }
  }
}
