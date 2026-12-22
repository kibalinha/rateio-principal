import { Injectable, signal } from '@angular/core';
import { UtilityType } from '../models';
import { DEFAULT_HIGH_VARIATION_THRESHOLD_PCT } from './bill-table.helpers';

export interface UtilityVariationConfig {
  readonly thresholds: Record<UtilityType, number>;
  readonly requireEvidenceForHighVariation: boolean;
}

const STORAGE_KEY = 'rateio_variation_config_v1';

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

@Injectable({
  providedIn: 'root'
})
export class VariationConfigService {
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

  setThreshold(utilityType: UtilityType, thresholdPct: number): number {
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
    return clean;
  }

  setRequireEvidenceForHighVariation(required: boolean): void {
    const next: UtilityVariationConfig = {
      ...this.config(),
      requireEvidenceForHighVariation: required
    };
    this.config.set(next);
    this.persist(next);
  }
}
