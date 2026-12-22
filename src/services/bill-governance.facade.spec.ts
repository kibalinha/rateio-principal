import { describe, it, expect, beforeEach, vi } from 'vitest';
import { BillGovernanceFacade } from './bill-governance.facade';
import { BillReadingActionsFacade } from './bill-reading-actions.facade';
import { BillImportFacade } from './bill-import.facade';
import { BillTableRow } from '../components/bill-subcomponents.types';
import { StoreReading } from '../models';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

function makeRow(overrides: Partial<BillTableRow> = {}): BillTableRow {
  return {
    storeId: 'store-1',
    luc: 'L-101',
    contrato: '1001',
    storeName: 'Loja Teste',
    meterNumber: 'M-101',
    active: true,
    consumption: 100,
    rawConsumption: 100,
    gasFactor: 1,
    isGasDistributed: false,
    cost: 120,
    originalCost: 120,
    excludedFromBill: false,
    hiddenFromTech: false,
    prevReading: 1000,
    prevConsumption: 80,
    prevCost: 96,
    prevReadingMonth: '2026-10',
    currentReading: 1100,
    constant: 1,
    adjustment: 1,
    adjustmentAdd: 0,
    fcm: 1,
    fluxoCost: 0,
    variation: 25,
    note: '',
    hasPhoto: false,
    isRead: true,
    isJustified: false,
    justificationReason: '',
    isFrequentZero: false,
    consecutiveZeroMonths: 0,
    learnedReason: '',
    isNegative: false,
    isZeroActive: false,
    isHugeTypoJump: false,
    isAtypicalJump: false,
    hasSuspiciousAlert: false,
    anomalyConfirmed: false,
    isRollover: false,
    alertSeverity: 'none',
    validationAlert: {
      hasAlert: false,
      type: 'none',
      severity: 'none',
      badgeLabel: '',
      title: '',
      message: '',
      avgConsumption: 80,
      prevConsumption: 80,
      prevReading: 1000,
      currentReading: 1100,
      consumption: 100,
      diffPct: 25
    },
    readingDiff: 100,
    ...overrides
  };
}

function makeReading(overrides: Partial<StoreReading> = {}): StoreReading {
  return {
    reading: 1000,
    constant: 1,
    adjustment: 1,
    calculatedConsumption: 0,
    ...overrides
  };
}

describe('BillGovernanceFacade', () => {
  let facade: BillGovernanceFacade;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    facade = new BillGovernanceFacade();
  });

  describe('permission enforcement (canConfigure / canEdit)', () => {
    it('blocks setThreshold when canConfigure is false without mutating config or recording audit log', () => {
      const initial = facade.getThreshold('luz');
      const setSpy = vi.spyOn(facade.variationConfigService, 'setThreshold');

      const result = facade.setThreshold('luz', '2026-11', 50, 'tech@shopping.com', false);

      expect(result).toBe(initial);
      expect(facade.getThreshold('luz')).toBe(initial);
      expect(setSpy).not.toHaveBeenCalled();
      expect(facade.auditEntriesForSelection('luz', '2026-11')).toHaveLength(0);
    });

    it('blocks setRequireEvidenceForHighVariation when canConfigure is false', () => {
      const setSpy = vi.spyOn(facade.variationConfigService, 'setRequireEvidenceForHighVariation');

      const allowed = facade.setRequireEvidenceForHighVariation(true, 'agua', '2026-11', 'tech@shopping.com', false);

      expect(allowed).toBe(false);
      expect(facade.requireEvidenceForHighVariation()).toBe(false);
      expect(setSpy).not.toHaveBeenCalled();
      expect(facade.auditEntriesForSelection('agua', '2026-11')).toHaveLength(0);
    });

    it('blocks markAnalystReviewed when canEdit is false (VIS or locked month)', () => {
      const analystSpy = vi.spyOn(facade.closingApprovalService, 'markAnalystReviewed');

      const reviewed = facade.markAnalystReviewed('luz', '2026-11', 'viewer@shopping.com', false);

      expect(reviewed).toBeNull();
      expect(analystSpy).not.toHaveBeenCalled();
      expect(facade.getApproval('luz', '2026-11').stage).toBe('pending');
      expect(facade.auditEntriesForSelection('luz', '2026-11')).toHaveLength(0);
    });

    it('blocks markManagerApproved and resetApproval when canConfigure is false', () => {
      const approveSpy = vi.spyOn(facade.closingApprovalService, 'markManagerApproved');
      const resetSpy = vi.spyOn(facade.closingApprovalService, 'reset');

      const approved = facade.markManagerApproved('gas', '2026-11', 'tech@shopping.com', false);
      const reset = facade.resetApproval('gas', '2026-11', 'tech@shopping.com', false);

      expect(approved).toBeNull();
      expect(reset).toBeNull();
      expect(approveSpy).not.toHaveBeenCalled();
      expect(resetSpy).not.toHaveBeenCalled();
      expect(facade.getApproval('gas', '2026-11').stage).toBe('pending');
      expect(facade.auditEntriesForSelection('gas', '2026-11')).toHaveLength(0);
    });
  });

  describe('audit logging', () => {
    it('records threshold_change, evidence_rule_change, analyst_review, manager_approve, justify, and meter_swap', () => {
      facade.setThreshold('luz', '2026-11', 45, 'admin@shopping.com', true);
      const evidenceOk = facade.setRequireEvidenceForHighVariation(true, 'luz', '2026-11', 'admin@shopping.com', true);
      expect(evidenceOk).toBe(true);
      expect(facade.requireEvidenceForHighVariation()).toBe(true);

      facade.markAnalystReviewed('luz', '2026-11', 'analista@shopping.com', true);
      const managerRecord = facade.markManagerApproved('luz', '2026-11', 'gerente@shopping.com', true);
      expect(managerRecord?.stage).toBe('manager_approved');

      const row = makeRow({ storeId: 's-42', luc: 'L-042' });
      facade.recordJustifyFromPreAudit(row, 'luz', '2026-11', 'analista@shopping.com');
      facade.recordAuditEvent({
        actor: 'admin@shopping.com',
        action: 'meter_swap',
        utilityType: 'luz',
        month: '2026-11',
        storeId: 's-42',
        luc: 'L-042',
        field: 'meter_swap',
        previousValue: { reading: 1000, constant: 1, virtual: null },
        newValue: { reading: 20, constant: 2, virtual: 140 },
        reason: 'Troca de medidor no meio do mês'
      });

      const entries = facade.auditEntriesForSelection('luz', '2026-11');
      const actions = entries.map(e => e.action);

      expect(actions).toEqual([
        'threshold_change',
        'evidence_rule_change',
        'analyst_review',
        'manager_approve',
        'justify',
        'meter_swap'
      ]);
      expect(entries[0]).toMatchObject({ field: 'highVariationThresholdPct', newValue: 45 });
      expect(entries[1]).toMatchObject({ field: 'requireEvidenceForHighVariation', previousValue: false, newValue: true });
      expect(entries[5]).toMatchObject({ storeId: 's-42', luc: 'L-042', reason: 'Troca de medidor no meio do mês' });
    });

    it('records approval_reset (not unfreeze_month) when resetApproval runs with canConfigure = true', () => {
      facade.markAnalystReviewed('luz', '2026-11', 'analista@shopping.com', true);
      const reset = facade.resetApproval('luz', '2026-11', 'admin@shopping.com', true);

      expect(reset?.stage).toBe('pending');
      const entries = facade.auditEntriesForSelection('luz', '2026-11');
      expect(entries.map(e => e.action)).toEqual(['analyst_review', 'approval_reset']);
      expect(entries[1]).toMatchObject({
        field: 'closingApproval.stage',
        newValue: 'pending',
        reason: 'Aprovação em 2 níveis reiniciada'
      });
    });

    it('isolates auditEntriesForSelection by utilityType and month', () => {
      facade.recordAuditEvent({
        actor: 'admin@shopping.com',
        action: 'justify',
        utilityType: 'agua',
        month: '2026-10',
        storeId: 's-1'
      });
      facade.recordAuditEvent({
        actor: 'admin@shopping.com',
        action: 'meter_swap',
        utilityType: 'luz',
        month: '2026-11',
        storeId: 's-2'
      });

      expect(facade.auditEntriesForSelection('agua', '2026-10')).toHaveLength(1);
      expect(facade.auditEntriesForSelection('luz', '2026-11')).toHaveLength(1);
      expect(facade.auditEntriesForSelection('gas', '2026-11')).toHaveLength(0);
    });
  });

  describe('cloud sync resilience, realtime & safe DI', () => {
    it('calls all three governance services and resolves even if one rejects', async () => {
      const auditSpy = vi.spyOn(facade.auditLogService, 'syncFromCloud').mockRejectedValue(new Error('audit down'));
      const approvalSpy = vi.spyOn(facade.closingApprovalService, 'syncFromCloud').mockResolvedValue(true);
      const configSpy = vi.spyOn(facade.variationConfigService, 'syncFromCloud').mockResolvedValue(true);

      await expect(facade.syncFromCloud('luz', '2026-11')).resolves.toBeUndefined();

      expect(auditSpy).toHaveBeenCalledWith('luz', '2026-11');
      expect(approvalSpy).toHaveBeenCalledTimes(1);
      expect(configSpy).toHaveBeenCalledTimes(1);
    });

    it('manages startRealtimeSync and stopRealtimeSync cleanly without leaking subscriptions', () => {
      let capturedCallback: ((table: string) => void) | null = null;
      const unsub1 = vi.fn();
      const unsub2 = vi.fn();
      let callCount = 0;

      const subscribeSpy = vi.fn((cb: (table: string) => void) => {
        capturedCallback = cb;
        callCount++;
        return callCount === 1 ? unsub1 : unsub2;
      });
      (facade as any).supabaseService = { subscribeToGovernanceChanges: subscribeSpy };
      const syncSpy = vi.spyOn(facade, 'syncFromCloud').mockResolvedValue(undefined);

      facade.startRealtimeSync(() => ({ utilityType: 'agua', month: '2026-12' }));
      expect(subscribeSpy).toHaveBeenCalledTimes(1);

      // Simulate realtime push
      capturedCallback?.('rateio_audit_logs');
      expect(syncSpy).toHaveBeenCalledWith('agua', '2026-12');

      // Re-subscribing cleans up previous subscription
      facade.startRealtimeSync(() => ({ utilityType: 'gas', month: '2026-12' }));
      expect(unsub1).toHaveBeenCalledTimes(1);
      expect(subscribeSpy).toHaveBeenCalledTimes(2);

      // Stopping cleans up active subscription
      facade.stopRealtimeSync();
      expect(unsub2).toHaveBeenCalledTimes(1);
    });

    it('no-ops runAiPreAudit safely when aiPreAuditService is null outside Angular DI', async () => {
      expect(facade.aiPreAuditService).toBeNull();
      await expect(facade.runAiPreAudit({ utilityType: 'luz', month: '2026-11', rows: [] })).resolves.toBeUndefined();
      expect(facade.isRunningAiPreAudit()).toBe(false);
    });
  });

  describe('modal states', () => {
    it('manages showAuditLogModal, showHighVariationReviewModal, showMeterSwapModal, and activeMeterSwapStore', () => {
      const row = makeRow({ storeId: 's-99', luc: 'L-099' });

      expect(facade.showAuditLogModal()).toBe(false);
      expect(facade.showHighVariationReviewModal()).toBe(false);
      expect(facade.showMeterSwapModal()).toBe(false);
      expect(facade.activeMeterSwapStore()).toBeNull();

      facade.openAuditLogModal();
      expect(facade.showAuditLogModal()).toBe(true);
      facade.closeAuditLogModal();
      expect(facade.showAuditLogModal()).toBe(false);

      facade.openHighVariationReviewModal();
      expect(facade.showHighVariationReviewModal()).toBe(true);
      facade.closeHighVariationReviewModal();
      expect(facade.showHighVariationReviewModal()).toBe(false);

      facade.openMeterSwapModal(row);
      expect(facade.showMeterSwapModal()).toBe(true);
      expect(facade.activeMeterSwapStore()).toEqual(row);
      facade.closeMeterSwapModal();
      expect(facade.showMeterSwapModal()).toBe(false);
      expect(facade.activeMeterSwapStore()).toBeNull();
    });
  });
});

describe('BillReadingActionsFacade', () => {
  let readingsMap: Map<string, StoreReading>;
  let governanceFacade: BillGovernanceFacade;
  let actionsFacade: BillReadingActionsFacade;
  let saveBill: ReturnType<typeof vi.fn>;
  let triggerQuickAutoSave: ReturnType<typeof vi.fn>;
  let showToast: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    readingsMap = new Map<string, StoreReading>([
      ['store-1', makeReading({ reading: 1100, constant: 1, note: 'Medidor revisado' })]
    ]);
    governanceFacade = new BillGovernanceFacade();
    actionsFacade = new BillReadingActionsFacade();
    saveBill = vi.fn();
    triggerQuickAutoSave = vi.fn();
    showToast = vi.fn();

    actionsFacade.setDependenciesForTest({
      authService: {
        canEditReadings: () => true,
        isTech: () => false,
        user: () => ({ email: 'admin@shopping.com' })
      } as any,
      indexedDb: { showToast } as any,
      ocrPhotoFacade: { syncPhotoReadingValue: vi.fn() } as any,
      governanceFacade
    });

    actionsFacade.configure({
      getUtilityType: () => 'luz',
      getSelectedMonth: () => '2026-11',
      canEdit: () => true,
      canConfigure: () => true,
      getTableData: () => [makeRow({ storeId: 'store-1', luc: 'L-101', currentReading: readingsMap.get('store-1')?.reading ?? 0 })],
      getFieldTableData: () => [makeRow({ storeId: 'store-1', luc: 'L-101' })],
      getPrevFrequentZeroPending: () => [],
      getReadingsForUtility: () => readingsMap,
      replaceReadingsForUtility: (_type, updated) => { readingsMap = updated; },
      createDefaultReadingForStore: () => makeReading(),
      markDataLoaded: vi.fn(),
      markPendingLocalEdits: vi.fn(),
      saveBill,
      flushAutoSave: vi.fn(),
      triggerQuickAutoSave,
      scheduleZeroReadingSave: vi.fn()
    });
  });

  it('applyDecimalTypoFix stores sanitized value and skips audit/save when unchanged', () => {
    // No-op: same value after sanitization
    actionsFacade.applyDecimalTypoFix('store-1', '1.100,00' as any);
    expect(saveBill).not.toHaveBeenCalled();
    expect(governanceFacade.auditEntriesForSelection('luz', '2026-11')).toHaveLength(0);

    // Real change: sanitized PT-BR string
    actionsFacade.applyDecimalTypoFix('store-1', '1.010,5' as any);
    expect(readingsMap.get('store-1')?.reading).toBe(1010.5);
    expect(saveBill).toHaveBeenCalledTimes(1);

    const entries = governanceFacade.auditEntriesForSelection('luz', '2026-11');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'reading_change',
      previousValue: 1100,
      newValue: 1010.5,
      reason: 'Sugestão decimal 10× aplicada'
    });
  });

  it('applyMeterSwap concatenates existing note with pipe separator, persists adjustment/fcm, and logs meter_swap', () => {
    const swapRow = makeRow({ storeId: 'store-1', luc: 'L-101' });
    governanceFacade.openMeterSwapModal(swapRow);

    actionsFacade.applyMeterSwap({
      storeId: 'store-1',
      oldMeterFinalReading: 1120,
      newMeterInitialReading: 0,
      newMeterCurrentReading: 45,
      oldConstant: 1,
      newConstant: 2,
      oldRollover: false,
      newRollover: false,
      adjustment: 1.347,
      fcm: 1.0727,
      totalConsumption: 210,
      note: 'Troca de medidor: antigo 1000→1120 (x1) + novo 0→45 (x2) = 210.00 kWh'
    });

    const updated = readingsMap.get('store-1');
    expect(updated?.virtual).toBe(210);
    expect(updated?.reading).toBe(45);
    expect(updated?.constant).toBe(2);
    expect(updated?.adjustment).toBe(1.347);
    expect(updated?.fcm).toBe(1.0727);
    expect(updated?.anomalyConfirmed).toBe(true);
    expect(updated?.note).toBe(
      'Medidor revisado | Troca de medidor: antigo 1000→1120 (x1) + novo 0→45 (x2) = 210.00 kWh'
    );
    expect(governanceFacade.showMeterSwapModal()).toBe(false);
    expect(triggerQuickAutoSave).toHaveBeenCalledTimes(1);

    const entries = governanceFacade.auditEntriesForSelection('luz', '2026-11');
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'meter_swap',
      storeId: 'store-1',
      reason: 'Medidor revisado | Troca de medidor: antigo 1000→1120 (x1) + novo 0→45 (x2) = 210.00 kWh'
    });
    expect(entries[0].newValue).toMatchObject({ adjustment: 1.347, fcm: 1.0727 });
  });
});

describe('BillImportFacade', () => {
  it('blocks confirmClearMonthStores when canConfigure is false', async () => {
    const importFacade = new BillImportFacade();
    const clearMonthlyStoreList = vi.fn();
    const clearBillForMonth = vi.fn();
    const alertSpy = vi.fn();
    const confirmSpy = vi.fn().mockReturnValue(true);
    const prevAlert = (globalThis as any).alert;
    const prevConfirm = (globalThis as any).confirm;
    vi.stubGlobal('alert', alertSpy);
    vi.stubGlobal('confirm', confirmSpy);

    try {
      importFacade.setDependenciesForTest({
        storeService: { clearMonthlyStoreList } as any,
        historyService: { clearBillForMonth } as any,
        indexedDb: { showToast: vi.fn() } as any
      });
      importFacade.configure({
        getUtilityType: () => 'luz',
        getSelectedMonth: () => '2026-11',
        getActiveStores: () => [],
        canConfigure: () => false,
        getReadingsForUtility: () => new Map(),
        replaceReadingsForUtility: vi.fn(),
        createDefaultReadingForStore: () => makeReading(),
        applyBillSummary: vi.fn(),
        saveBill: vi.fn(),
        cancelAutoSaveAndBeginLoading: vi.fn(),
        resetFormValues: vi.fn(),
        reloadCurrentSelection: vi.fn()
      });

      await importFacade.confirmClearMonthStores();

      expect(alertSpy).toHaveBeenCalledTimes(1);
      expect(confirmSpy).not.toHaveBeenCalled();
      expect(clearMonthlyStoreList).not.toHaveBeenCalled();
      expect(clearBillForMonth).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('alert', prevAlert);
      vi.stubGlobal('confirm', prevConfirm);
    }
  });
});
