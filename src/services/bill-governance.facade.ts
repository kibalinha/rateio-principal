import { Injectable, inject, signal } from '@angular/core';
import { UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { AiPreAuditResult, AiPreAuditService, buildJustificationDraft } from './ai-pre-audit.service';
import { AuditLogService } from './audit-log.service';
import { VariationConfigService } from './variation-config.service';
import { ClosingApprovalRecord, ClosingApprovalService } from './closing-approval.service';
import { buildExecutiveClosingSummary } from './closing-summary.helpers';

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
 * trilha de auditoria, pré-auditoria IA e resumo executivo de fechamento.
 * Mantém BillCalculatorFacade enxuto seguindo o mesmo padrão de BillOcrPhotoFacade / BillExportFacade.
 */
@Injectable()
export class BillGovernanceFacade {
  readonly aiPreAuditService = inject(AiPreAuditService);
  readonly auditLogService = inject(AuditLogService);
  readonly variationConfigService = inject(VariationConfigService);
  readonly closingApprovalService = inject(ClosingApprovalService);

  readonly highVariationMinCostImpact = signal<number>(0);
  readonly highVariationOnlyUnjustified = signal<boolean>(false);
  readonly summaryCopied = signal<boolean>(false);

  // AI Pre-Audit Modal State
  readonly showAiPreAuditModal = signal<boolean>(false);
  readonly isRunningAiPreAudit = signal<boolean>(false);
  readonly aiPreAuditResult = signal<AiPreAuditResult | null>(null);

  getThreshold(utilityType: UtilityType): number {
    return this.variationConfigService.getThreshold(utilityType);
  }

  setThreshold(utilityType: UtilityType, month: string, pct: number, actor: string): number {
    const prev = this.variationConfigService.getThreshold(utilityType);
    const updated = this.variationConfigService.setThreshold(utilityType, pct);
    if (prev !== updated) {
      this.auditLogService.record({
        actor: actor || 'operador',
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

  getApproval(utilityType: UtilityType, month: string): ClosingApprovalRecord {
    return this.closingApprovalService.get(utilityType, month);
  }

  markAnalystReviewed(utilityType: UtilityType, month: string, actor: string): ClosingApprovalRecord {
    const record = this.closingApprovalService.markAnalystReviewed(utilityType, month, actor);
    this.auditLogService.record({
      actor: actor || 'analista',
      action: 'analyst_review',
      utilityType,
      month,
      field: 'closingApproval.stage',
      newValue: record.stage
    });
    return record;
  }

  markManagerApproved(utilityType: UtilityType, month: string, actor: string): ClosingApprovalRecord {
    const record = this.closingApprovalService.markManagerApproved(utilityType, month, actor);
    this.auditLogService.record({
      actor: actor || 'gerencia',
      action: 'manager_approve',
      utilityType,
      month,
      field: 'closingApproval.stage',
      newValue: record.stage
    });
    return record;
  }

  resetApproval(utilityType: UtilityType, month: string, actor: string): ClosingApprovalRecord {
    const record = this.closingApprovalService.reset(utilityType, month);
    this.auditLogService.record({
      actor: actor || 'operador',
      action: 'unfreeze_month',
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
    this.auditLogService.record({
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
