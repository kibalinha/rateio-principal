import { UtilityType, CostItem } from './utility.model';

export interface StoreVoucherData {
  storeName: string;
  luc: string;
  contrato?: string;
  utilityType: UtilityType;
  utilityLabel: string;
  unit: string;
  month: string;
  monthLabel: string;
  prevReading: number;
  prevConsumption?: number;
  prevCost?: number;
  currentReading: number;
  readingDiff: number;
  constant: number;
  adjustment: number;
  adjustmentAdd?: number;
  fluxoCost?: number;
  consumption: number;
  rawConsumption?: number;
  gasFactor?: number;
  unitPrice: number;
  totalCost: number;
  originalCost?: number;
  excludedFromBill?: boolean;
  variationPct?: number;
  note?: string;
  photoDataUrl?: string;
  photoCapturedAt?: string;
  issueDate?: string;
}

export interface CalculatorExportRow {
  storeId: string;
  luc: string;
  contrato?: string;
  storeName: string;
  prevReading?: number;
  prevConsumption?: number;
  currentReading?: number;
  isRollover?: boolean;
  constant?: number;
  adjustment?: number;
  adjustmentAdd?: number;
  fcm?: number;
  rawConsumption?: number;
  gasFactor?: number;
  virtual?: number | null;
  consumption: number;
  variation?: number;
  fluxoCost?: number;
  prevCost?: number;
  cost: number;
  originalCost?: number;
  excludedFromBill?: boolean;
  isJustified?: boolean;
  justificationReason?: string;
  note?: string;
}

export interface CalculatorExcelOptions {
  utilityType: UtilityType;
  utilityLabel: string;
  unit: string;
  month: string;
  unitPrice: number;
  totalBill: number;
  totalConsumption: number;
  totalDistributedCost: number;
  totalStoreConsumption: number;
  costItems: CostItem[];
  consumptionInput: unknown;
  tableData: CalculatorExportRow[];
  airConditioningConsumption?: number;
  airConditioningCost?: number;
  commonAreaConsumption?: number;
  commonAreaCost?: number;
}

export interface PackageZipOptions extends CalculatorExcelOptions {
  photos?: Record<string, {
    photoDataUrl?: string;
    luc?: string;
    storeName?: string;
    capturedAt?: string;
    readingValue?: number;
    note?: string;
  }>;
}
