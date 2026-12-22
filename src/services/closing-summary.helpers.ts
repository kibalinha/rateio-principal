import { UtilityType } from '../models';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { computeReconciliationBalance } from './apportionment-engine.service';
import { isBillRowHighVariation, isBillRowUnjustified } from './bill-table.helpers';

export interface ExecutiveClosingSummaryInput {
  utilityType: UtilityType;
  month: string;
  thresholdPct: number;
  minCostImpact: number;
  totalBillAmount: number;
  totalDistributedCost: number;
  airConditioningCost: number;
  commonAreaCost: number;
  rows: BillTableRow[];
  analystReviewedBy?: string | null;
  managerApprovedBy?: string | null;
}

const UTILITY_LABELS: Record<UtilityType, string> = {
  luz: 'Energia Elétrica',
  agua: 'Água',
  gas: 'Gás'
};

function formatBrl(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Gera resumo executivo em texto pronto para envio por e-mail / WhatsApp / Controladoria.
 */
export function buildExecutiveClosingSummary(input: ExecutiveClosingSummaryInput): string {
  const balance = computeReconciliationBalance({
    totalBill: input.totalBillAmount,
    tenantsCost: input.totalDistributedCost,
    acCost: input.airConditioningCost,
    commonAreaCost: input.commonAreaCost
  });

  const highVarRows = input.rows
    .filter(r =>
      isBillRowHighVariation(r, {
        thresholdPct: input.thresholdPct,
        minCostImpact: input.minCostImpact
      })
    )
    .sort((a, b) => Math.abs((b.cost - b.prevCost)) - Math.abs((a.cost - a.prevCost)));

  const missingPhotoCount = highVarRows.filter(r => !r.hasPhoto).length;
  const unjustifiedCount = highVarRows.filter(r => isBillRowUnjustified(r)).length;

  const lines: string[] = [
    `📊 RESUMO DE FECHAMENTO — ${UTILITY_LABELS[input.utilityType]} (${input.month})`,
    `• Fatura concessionária: ${formatBrl(balance.totalBill)}`,
    `• Rateado lojistas: ${formatBrl(input.totalDistributedCost)}`,
    `• Ar-condicionado: ${formatBrl(input.airConditioningCost)}`,
    `• Área comum: ${formatBrl(input.commonAreaCost)}`,
    `• Ajuste/resíduo de centavos: ${formatBrl(balance.diffAmount)} (${balance.isBalanced ? 'OK' : 'REVISAR'})`,
    '',
    `🚨 Desvios fora de ±${input.thresholdPct}% (piso ${formatBrl(input.minCostImpact)}): ${highVarRows.length} loja(s)`,
    `• Sem foto: ${missingPhotoCount} | Sem justificativa: ${unjustifiedCount}`
  ];

  if (highVarRows.length > 0) {
    lines.push('', 'Principais desvios:');
    for (const row of highVarRows.slice(0, 8)) {
      const diff = row.cost - row.prevCost;
      const sign = row.variation > 0 ? '+' : '';
      const diffSign = diff > 0 ? '+' : '';
      const flags = [
        row.hasPhoto ? 'c/ foto' : 'SEM FOTO',
        isBillRowUnjustified(row) ? 'sem just.' : 'justificada'
      ].join(', ');
      lines.push(
        `  - ${row.luc} ${row.storeName}: ${sign}${row.variation.toFixed(1)}% (${diffSign}${formatBrl(diff)}) [${flags}]`
      );
    }
    if (highVarRows.length > 8) {
      lines.push(`  ... e mais ${highVarRows.length - 8} loja(s).`);
    }
  }

  lines.push(
    '',
    `✅ Aprovação: Analista ${input.analystReviewedBy ? `(${input.analystReviewedBy})` : '(pendente)'} | Gerência ${input.managerApprovedBy ? `(${input.managerApprovedBy})` : '(pendente)'}`
  );

  return lines.join('\n');
}
