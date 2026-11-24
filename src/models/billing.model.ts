import { Store } from './store.model';
import { CostItem } from './utility.model';

export type StoreReading = {
  reading: number;       // Leitura Atual
  constant: number;      // Constante do medidor (Luz)
  virtual?: number | null; // Consumo Virtual (override)
  adjustment: number;    // Fator de ajuste Multiplicador (Luz/Água/Gás - Ajuste X)
  
  // Campos opcionais para Gás
  adjustmentAdd?: number; // Ajuste (+) Adicional em R$ (soma ao valor final da loja)
  fcm?: number;           // Fator de Correção do Medidor (FCM)
  fluxoCost?: number;     // Recuperação de Fluxo (R$)

  rawConsumption?: number;// Consumo medido bruto antes do rateio proporcional (Gás)
  gasFactor?: number;     // Fator de rateio proporcional aplicado (Gás)
  calculatedConsumption: number; // Consumo Final calculado/salvo
  cost?: number;          // Custo / Valor final faturado em R$
  note?: string;          // Observação de campo (ex: 'Relógio embaçado', 'Loja em reforma')
  hasPhoto?: boolean;     // Comprovante / Foto de Evidência gravada no IndexedDB
  photoTimestamp?: string;// Data/hora da captura da foto

  // Auditoria Inteligente e Anti-Erro em Campo
  anomalyConfirmed?: boolean; // Confirmado intencionalmente pelo técnico
  isRollover?: boolean;       // Marcado como virada física de medidor (9999 -> 0000)
  isJustified?: boolean;      // Loja justificada pelo técnico (ex: fechada/em reforma/consumo zero)
  justificationReason?: string; // Motivo da justificativa
  meterNumber?: string;       // Número de identificação/série do relógio
  excludedFromBill?: boolean; // Se marcado ("Fora do SAP"), o valor e consumo da loja são transferidos para a Área Comum

  // Metadados da Loja para reconciliação entre meses
  luc?: string;
  contrato?: string;
  storeName?: string;
  updatedAtMs?: number;
};

export interface LuzConsumptionInput {
  bss1?: number;
  bss2?: number;
  bss3?: number;
  bss4?: number;
}

export interface BillData {
  costItems: CostItem[];
  // Mantido compatível com leituras legadas que acessam .bss1 sem narrowing em componentes externos
  consumptionInput: any;
  acInput: number;
  readings: Record<string, StoreReading | number>; 
  manualBill?: number;
  manualConsumption?: number;
  lastUpdated: string;
  isLocked?: boolean;
  lockedAt?: string;
  lockedBy?: string;
  gasAutoDistribute?: boolean; // Rateio 100% proporcional automático no Gás

  // Concurrency & Versioning (Passo D: Optimistic Locking)
  version?: number;
  clientSessionId?: string;
  lastModifiedMs?: number;
}

export interface StorageQuotaInfo {
  usageBytes: number;
  quotaBytes: number;
  usageFormatted: string;
  quotaFormatted: string;
  percentUsed: number;
  isWarning: boolean;      // >= 80%
  isCritical: boolean;     // >= 95%
  persisted: boolean;
}

export interface ExcelImportRowPreview {
  rawRow: Record<string, unknown>;
  matchedStore?: Store;
  catalogStore?: Store;
  storeName: string;
  luc: string;
  contrato?: string;
  meterNumber?: string;
  routeOrder?: number;
  reading: number;
  prevReading: number;
  sheetPrevReading?: number;
  hasPrevInSystem?: boolean;
  consumptionPreview: number;
  constant?: number;
  adjustment?: number;
  virtual?: number;
  adjustmentAdd?: number;
  fcm?: number;
  fluxoCost?: number;
  note?: string;
  hasActivity?: boolean;
  status: 'matched' | 'will_link' | 'will_create' | 'unmatched';
  message: string;
}

export interface AnomalyModalData {
  storeId: string;
  storeName: string;
  luc: string;
  type: string;
  title: string;
  message: string;
  severity: 'critical' | 'warning' | 'confirmed' | 'none';
  currentReading: number;
  prevReading: number;
  consumption: number;
  avgConsumption: number;
  unit: string;
  isConfirmed: boolean;
  isRollover: boolean;
  diffPct: number | null;
}
