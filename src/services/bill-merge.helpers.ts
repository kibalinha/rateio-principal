import { StoreReading, BillData } from '../models';

export function hasNumericStoreReading(r: StoreReading | number | undefined | null): boolean {
  if (r === undefined || r === null) return false;
  if (typeof r === 'number') return r > 0;
  return Boolean(
    (r.reading && r.reading > 0) ||
    (r.virtual !== undefined && r.virtual !== null) ||
    (r.calculatedConsumption && r.calculatedConsumption > 0)
  );
}

export function isPopulatedStoreReading(r: StoreReading | number | undefined | null): boolean {
  if (r === undefined || r === null) return false;
  if (typeof r === 'number') return r > 0;
  return Boolean(
    hasNumericStoreReading(r) ||
    r.isJustified ||
    r.hasPhoto ||
    (r.note && r.note.trim().length > 0)
  );
}

function mergePhotoAndNoteMetadata(
  primary: StoreReading | number,
  secondary: StoreReading | number
): StoreReading | number {
  if (!primary || typeof primary !== 'object' || !secondary || typeof secondary !== 'object') {
    return primary;
  }
  const merged: StoreReading = { ...primary };
  if (!merged.hasPhoto && secondary.hasPhoto) {
    merged.hasPhoto = true;
    if (!merged.photoTimestamp && secondary.photoTimestamp) {
      merged.photoTimestamp = secondary.photoTimestamp;
    }
  }
  if ((!merged.note || !merged.note.trim()) && secondary.note && secondary.note.trim()) {
    merged.note = secondary.note;
  }
  return merged;
}

function getReadingUpdatedAtMs(r: StoreReading | number | undefined | null): number {
  if (r && typeof r === 'object' && typeof r.updatedAtMs === 'number' && !Number.isNaN(r.updatedAtMs)) {
    return r.updatedAtMs;
  }
  return 0;
}

export function mergeStoreReadings(
  localReadings: Record<string, StoreReading | number> = {},
  remoteReadings: Record<string, StoreReading | number> = {},
  isLocalNewer: boolean
): { mergedReadings: Record<string, StoreReading | number>; tookLocalContribution: boolean } {
  const allStoreIds = new Set([
    ...Object.keys(remoteReadings || {}),
    ...Object.keys(localReadings || {})
  ]);
  const mergedReadings: Record<string, StoreReading | number> = {};
  let tookLocalContribution = false;

  for (const storeId of allStoreIds) {
    const localR = localReadings?.[storeId];
    const remoteR = remoteReadings?.[storeId];

    if (localR !== undefined && remoteR === undefined) {
      mergedReadings[storeId] = localR;
      if (isPopulatedStoreReading(localR)) {
        tookLocalContribution = true;
      }
      continue;
    }

    if (remoteR !== undefined && localR === undefined) {
      mergedReadings[storeId] = remoteR;
      continue;
    }

    if (localR !== undefined && remoteR !== undefined) {
      const localPop = isPopulatedStoreReading(localR);
      const remotePop = isPopulatedStoreReading(remoteR);
      const localNum = hasNumericStoreReading(localR);
      const remoteNum = hasNumericStoreReading(remoteR);
      const localJustified = typeof localR === 'object' && localR !== null && Boolean(localR.isJustified);
      const remoteJustified = typeof remoteR === 'object' && remoteR !== null && Boolean(remoteR.isJustified);

      if (localPop && !remotePop) {
        mergedReadings[storeId] = localR;
        tookLocalContribution = true;
      } else if (remotePop && !localPop) {
        mergedReadings[storeId] = remoteR;
      } else if (localNum && !remoteNum && !remoteJustified) {
        // Nunca deixar uma entrada zerada (ex.: apenas hasPhoto: true de um celular desatualizado)
        // sobrescrever uma leitura numérica válida.
        mergedReadings[storeId] = mergePhotoAndNoteMetadata(localR, remoteR);
        tookLocalContribution = true;
      } else if (remoteNum && !localNum && !localJustified) {
        mergedReadings[storeId] = mergePhotoAndNoteMetadata(remoteR, localR);
      } else {
        const localTs = getReadingUpdatedAtMs(localR);
        const remoteTs = getReadingUpdatedAtMs(remoteR);
        if (localTs > remoteTs) {
          mergedReadings[storeId] = localR;
          tookLocalContribution = true;
        } else if (remoteTs > localTs) {
          mergedReadings[storeId] = remoteR;
        } else {
          mergedReadings[storeId] = isLocalNewer ? localR : remoteR;
          if (isLocalNewer) {
            tookLocalContribution = true;
          }
        }
      }
    }
  }

  return { mergedReadings, tookLocalContribution };
}

export function mergeBillData(
  local: BillData,
  remote: BillData
): { merged: BillData; shouldSyncRemote: boolean } {
  const localVersion = local.version || 0;
  const remoteVersion = remote.version || 0;
  const rawLocalTime = local.lastModifiedMs || (local.lastUpdated ? new Date(local.lastUpdated).getTime() : 0);
  const rawRemoteTime = remote.lastModifiedMs || (remote.lastUpdated ? new Date(remote.lastUpdated).getTime() : 0);
  const localTime = Number.isFinite(rawLocalTime) ? rawLocalTime : 0;
  const remoteTime = Number.isFinite(rawRemoteTime) ? rawRemoteTime : 0;

  // Resolução de Conflitos OCC (Optimistic Concurrency Control):
  // 1. Se a versão local é maior, a alteração foi realizada neste dispositivo e ainda não sincronizou completamente com a nuvem.
  // 2. Se as versões empatarem, vence o timestamp mais recente.
  const isLocalNewer = localVersion > remoteVersion || (localVersion === remoteVersion && localTime > remoteTime);

  const { mergedReadings, tookLocalContribution } = mergeStoreReadings(
    local.readings || {},
    remote.readings || {},
    isLocalNewer
  );

  const baseBill = isLocalNewer ? local : remote;
  const merged: BillData = {
    ...baseBill,
    readings: mergedReadings
  };

  return {
    merged,
    shouldSyncRemote: isLocalNewer || tookLocalContribution
  };
}
