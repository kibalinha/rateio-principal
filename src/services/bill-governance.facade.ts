import { Injectable, computed, inject, signal } from '@angular/core';
import { UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { AiPreAuditResult, AiPreAuditService, buildJustificationDraft } from './ai-pre-audit.service';
import { AuditLogEntry, AuditLogService } from './audit-log.service';
import { VariationConfigService } from './variation-config.service';
import { ClosingApprovalRecord, ClosingApprovalService } from './closing-approval.service';
import { buildExecutiveClosingSummary } from './closing-summary.helpers';
import { SupabaseService } from './supabase.service';

function safeInject<T>(token: new (...args: any[]) => T, fallback: () => T): T {
  try {
    return inject(token);
  } catch {
    return fallback();
  }
}

export interface GovernanceSummaryContext {
  utilityType: UtilityType;
  month: string;
  totalBillAmount: number;
  totalDistributedCost: number;
  airConditioningCost: number;
  commonAreaCost: number;
  rows: BillTableRow[];
}

/**
 * Sub-facade dedicada à governança, aprovação em 2 níveis, filtro de variação ±%,
 * regra de evidência obrigatória, trilha de auditoria, pré-auditoria IA, modais de revisão/troca
 * e resumo executivo de fechamento.
 */
@Injectable()
export class BillGovernanceFacade {
  readonly aiPreAuditService: AiPreAuditService | null = (() => {
    try {
      return inject(AiPreAuditService);
    } catch {
      return null;
    }
  })();
  readonly supabaseService: SupabaseService | null = (() => {
    try {
      return inject(SupabaseService);
    } catch {
      return null;
    }
  })();
  readonly auditLogService = safeInject(AuditLogService, () => new AuditLogService());
  readonly variationConfigService = safeInject(VariationConfigService, () => new VariationConfigService());
  readonly closingApprovalService = safeInject(ClosingApprovalService, () => new ClosingApprovalService());

  private unsubscribeRealtime: (() => void) | null = null;

  readonly highVariationMinCostImpact = signal<number>(0);
  readonly highVariationOnlyUnjustified = signal<boolean>(false);
  readonly summaryCopied = signal<boolean>(false);
  readonly isAuditSyncing = this.auditLogService.isSyncing;
  readonly requireEvidenceForHighVariation = computed(
    () => this.variationConfigService.config().requireEvidenceForHighVariation
  );

  // Governance Modals State
  readonly showAuditLogModal = signal<boolean>(false);
  readonly showHighVariationReviewModal = signal<boolean>(false);
  readonly showMeterSwapModal = signal<boolean>(false);
  readonly activeMeterSwapStore = signal<BillTableRow | null>(null);

  // AI Pre-Audit Modal State
  readonly showAiPreAuditModal = signal<boolean>(false);
  readonly isRunningAiPreAudit = signal<boolean>(false);
  readonly aiPreAuditResult = signal<AiPreAuditResult | null>(null);

  auditEntriesForSelection(utilityType: UtilityType, month: string): readonly AuditLogEntry[] {
    return this.auditLogService.getByMonth(utilityType, month);
  }

  recordAuditEvent(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    return this.auditLogService.record(entry);
  }

  async syncFromCloud(utilityType?: UtilityType, month?: string): Promise<void> {
    await Promise.allSettled([
      this.auditLogService.syncFromCloud(utilityType, month),
      this.closingApprovalService.syncFromCloud(),
      this.variationConfigService.syncFromCloud()
    ]);
  }

  startRealtimeSync(getContext: () => { utilityType: UtilityType; month: string }): void {
    this.stopRealtimeSync();
    const sub = this.supabaseService?.subscribeToGovernanceChanges;
    if (typeof sub !== 'function') return;
    try {
      this.unsubscribeRealtime = sub.call(this.supabaseService, () => {
        const ctx = getContext();
        void this.syncFromCloud(ctx.utilityType, ctx.month);
      });
    } catch {
      this.unsubscribeRealtime = null;
    }
  }

  stopRealtimeSync(): void {
    if (this.unsubscribeRealtime) {
      try {
        this.unsubscribeRealtime();
      } catch {
        // Ignora erro de cleanup
      }
      this.unsubscribeRealtime = null;
    }
  }

  openAuditLogModal(): void {
    this.showAuditLogModal.set(true);
  }

  closeAuditLogModal(): void {
    this.showAuditLogModal.set(false);
  }

  openHighVariationReviewModal(): void {
    this.showHighVariationReviewModal.set(true);
  }

  closeHighVariationReviewModal(): void {
    this.showHighVariationReviewModal.set(false);
  }

  openMeterSwapModal(store: BillTableRow): void {
    this.activeMeterSwapStore.set(store);
    this.showMeterSwapModal.set(true);
  }

  closeMeterSwapModal(): void {
    this.showMeterSwapModal.set(false);
    this.activeMeterSwapStore.set(null);
  }

  getThreshold(utilityType: UtilityType): number {
    return this.variationConfigService.getThreshold(utilityType);
  }

  setThreshold(
    utilityType: UtilityType,
    month: string,
    pct: number,
    actor: string,
    canConfigure = true
  ): number {
    const prev = this.variationConfigService.getThreshold(utilityType);
    if (!canConfigure) return prev;
    const safeActor = actor || 'operador';
    const updated = this.variationConfigService.setThreshold(utilityType, pct, safeActor);
    if (prev !== updated) {
      this.recordAuditEvent({
        actor: safeActor,
        action: 'threshold_change',
        utilityType,
        month,
        field: 'highVariationThresholdPct',
        previousValue: prev,
        newValue: updated
      });
    }
    return updated;
  }

  setRequireEvidenceForHighVariation(
    required: boolean,
    utilityType: UtilityType,
    month: string,
    actor: string,
    canConfigure = true
  ): boolean {
    if (!canConfigure) return false;
    const prev = this.variationConfigService.config().requireEvidenceForHighVariation;
    const safeActor = actor || 'operador';
    this.variationConfigService.setRequireEvidenceForHighVariation(required, safeActor);
    if (prev !== required) {
      this.recordAuditEvent({
        actor: safeActor,
        action: 'evidence_rule_change',
        utilityType,
        month,
        field: 'requireEvidenceForHighVariation',
        previousValue: prev,
        newValue: required
      });
    }
    return true;
  }

  getApproval(utilityType: UtilityType, month: string): ClosingApprovalRecord {
    return this.closingApprovalService.get(utilityType, month);
  }

  markAnalystReviewed(
    utilityType: UtilityType,
    month: string,
    actor: string,
    canEdit = true
  ): ClosingApprovalRecord | null {
    if (!canEdit) return null;
    const safeActor = actor || 'analista';
    const record = this.closingApprovalService.markAnalystReviewed(utilityType, month, safeActor);
    this.recordAuditEvent({
      actor: safeActor,
      action: 'analyst_review',
      utilityType,
      month,
      field: 'closingApproval.stage',
      newValue: record.stage
    });
    return record;
  }

  markManagerApproved(
    utilityType: UtilityType,
    month: string,
    actor: string,
    canConfigure = true
  ): ClosingApprovalRecord | null {
    if (!canConfigure) return null;
    const safeActor = actor || 'gerencia';
    const record = this.closingApprovalService.markManagerApproved(utilityType, month, safeActor);
    this.recordAuditEvent({
      actor: safeActor,
      action: 'manager_approve',
      utilityType,
      month,
      field: 'closingApproval.stage',
      newValue: record.stage
    });
    return record;
  }

  resetApproval(
    utilityType: UtilityType,
    month: string,
    actor: string,
    canConfigure = true
  ): ClosingApprovalRecord | null {
    if (!canConfigure) return null;
    const record = this.closingApprovalService.reset(utilityType, month);
    this.recordAuditEvent({
      actor: actor || 'operador',
      action: 'approval_reset',
      utilityType,
      month,
      field: 'closingApproval.stage',
      newValue: record.stage,
      reason: 'Aprovação em 2 níveis reiniciada'
    });
    return record;
  }

  async runAiPreAudit(params: {
    utilityType: UtilityType;
    month: string;
    rows: BillTableRow[];
  }): Promise<void> {
    if (!this.aiPreAuditService?.auditHighVariationStores) return;
    this.isRunningAiPreAudit.set(true);
    try {
      const result = await this.aiPreAuditService.auditHighVariationStores({
        utilityType: params.utilityType,
        month: params.month,
        thresholdPct: this.getThreshold(params.utilityType),
        minCostImpact: this.highVariationMinCostImpact(),
        rows: params.rows
      });
      this.aiPreAuditResult.set(result);
    } finally {
      this.isRunningAiPreAudit.set(false);
    }
  }

  recordJustifyFromPreAudit(row: BillTableRow, utilityType: UtilityType, month: string, actor: string): void {
    this.recordAuditEvent({
      actor: actor || 'operador',
      action: 'justify',
      utilityType,
      month,
      storeId: row.storeId,
      luc: row.luc,
      reason: 'Aberta justificativa via Pré-auditoria IA'
    });
  }

  getJustificationDraft(row: BillTableRow, utilityType: UtilityType, month: string): string {
    return buildJustificationDraft(row, utilityType, month);
  }

  async copyExecutiveClosingSummary(ctx: GovernanceSummaryContext): Promise<string> {
    const approval = this.getApproval(ctx.utilityType, ctx.month);
    const text = buildExecutiveClosingSummary({
      utilityType: ctx.utilityType,
      month: ctx.month,
      thresholdPct: this.getThreshold(ctx.utilityType),
      minCostImpact: this.highVariationMinCostImpact(),
      totalBillAmount: ctx.totalBillAmount,
      totalDistributedCost: ctx.totalDistributedCost,
      airConditioningCost: ctx.airConditioningCost,
      commonAreaCost: ctx.commonAreaCost,
      rows: ctx.rows,
      analystReviewedBy: approval.analystReviewedBy,
      managerApprovedBy: approval.managerApprovedBy
    });
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        this.summaryCopied.set(true);
        setTimeout(() => this.summaryCopied.set(false), 2500);
      }
    } catch {
      // Clipboard indisponível
    }
    return text;
  }
}
