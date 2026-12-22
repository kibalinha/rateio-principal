import { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseHiddenFromTechUtilitySchema } from '../models/schemas/supabase.schema';

export type GovernanceTable =
  | 'rateio_audit_logs'
  | 'rateio_closing_approvals'
  | 'rateio_variation_configs';

export const GOVERNANCE_TABLES: readonly GovernanceTable[] = [
  'rateio_audit_logs',
  'rateio_closing_approvals',
  'rateio_variation_configs'
];

export type HiddenFromTechPayload =
  | {
      version: 2;
      byUtility: {
        luz: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
        agua: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
        gas: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
      };
    }
  | string[];

export interface HiddenFromTechResult {
  version?: number;
  byUtility?: {
    luz: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
    agua: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
    gas: { hiddenIds: string[]; hiddenLucs: string[]; hiddenContratos?: string[] };
  };
  hiddenIds: string[];
  hiddenLucs: string[];
}

export function isGovernanceMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code;
  const msg = error.message || '';
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('Could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

/**
 * Busca logs de auditoria no Supabase (opcionalmente filtrados por utilidade e mês).
 * Retorna null graciosamente caso a tabela ainda não exista ou haja falha de rede.
 */
export async function fetchAuditLogsFromRepo(
  getClient: () => SupabaseClient,
  utilityType?: string,
  month?: string
): Promise<any[] | null> {
  try {
    const client = getClient();
    let query = client
      .from('rateio_audit_logs')
      .select('*')
      .order('timestamp', { ascending: false })
      .limit(500);

    if (utilityType) {
      query = query.eq('utility_type', utilityType);
    }
    if (month) {
      query = query.eq('month', month);
    }

    const { data, error } = await query;
    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao buscar logs de auditoria no Supabase:', error);
      }
      return null;
    }

    return Array.isArray(data) ? data : [];
  } catch {
    return null;
  }
}

/**
 * Insere (de forma idempotente e append-only, sem UPDATE) um registro de auditoria no Supabase.
 */
export async function insertAuditLogInRepo(
  getClient: () => SupabaseClient,
  entry: Record<string, unknown>
): Promise<boolean> {
  try {
    const client = getClient();
    const { error } = await client
      .from('rateio_audit_logs')
      .upsert(entry, { onConflict: 'id', ignoreDuplicates: true });

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao salvar log de auditoria no Supabase:', error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Busca aprovações de fechamento em 2 níveis armazenadas no Supabase.
 */
export async function fetchClosingApprovalsFromRepo(
  getClient: () => SupabaseClient
): Promise<any[] | null> {
  try {
    const client = getClient();
    const { data, error } = await client
      .from('rateio_closing_approvals')
      .select('*');

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao buscar aprovações de fechamento no Supabase:', error);
      }
      return null;
    }

    return Array.isArray(data) ? data : [];
  } catch {
    return null;
  }
}

/**
 * Salva ou atualiza uma aprovação de fechamento em 2 níveis no Supabase.
 */
export async function upsertClosingApprovalInRepo(
  getClient: () => SupabaseClient,
  record: Record<string, unknown>
): Promise<boolean> {
  try {
    const client = getClient();
    const { error } = await client
      .from('rateio_closing_approvals')
      .upsert(record, { onConflict: 'id' });

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao salvar aprovação de fechamento no Supabase:', error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove uma aprovação de fechamento no Supabase.
 */
export async function deleteClosingApprovalInRepo(
  getClient: () => SupabaseClient,
  utilityType: string,
  month: string
): Promise<boolean> {
  try {
    const client = getClient();
    const id = `${utilityType}:${month}`;
    const { error } = await client
      .from('rateio_closing_approvals')
      .delete()
      .eq('id', id);

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao excluir aprovação de fechamento no Supabase:', error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Busca configurações de limiar de variação e exigência de evidência no Supabase.
 */
export async function fetchVariationConfigsFromRepo(
  getClient: () => SupabaseClient
): Promise<any[] | null> {
  try {
    const client = getClient();
    const { data, error } = await client
      .from('rateio_variation_configs')
      .select('*');

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao buscar configurações de variação no Supabase:', error);
      }
      return null;
    }

    return Array.isArray(data) ? data : [];
  } catch {
    return null;
  }
}

/**
 * Salva ou atualiza a configuração de variação de uma utilidade no Supabase.
 */
export async function upsertVariationConfigInRepo(
  getClient: () => SupabaseClient,
  config: Record<string, unknown>
): Promise<boolean> {
  try {
    const client = getClient();
    const { error } = await client
      .from('rateio_variation_configs')
      .upsert(config, { onConflict: 'utility_type' });

    if (error) {
      if (!isGovernanceMissingTableError(error)) {
        console.warn('Erro ao salvar configuração de variação no Supabase:', error);
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Assina alterações em tempo real (postgres_changes) nas 3 tabelas de governança.
 * Retorna função de cancelamento (unsubscribe) segura mesmo se o Realtime não estiver disponível.
 */
export function subscribeToGovernanceChangesInRepo(
  getClient: () => SupabaseClient,
  onChange: (table: GovernanceTable) => void,
  onLog?: (entry: string) => void
): () => void {
  try {
    const client = getClient();
    const channelName = `governance_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    let channel = client.channel(channelName);

    for (const table of GOVERNANCE_TABLES) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        (payload: { eventType?: string }) => {
          onLog?.(`⚡ Alteração em tempo real recebida na tabela "${table}" (${payload?.eventType || 'change'}).`);
          onChange(table);
        }
      );
    }

    channel.subscribe();

    return () => {
      try {
        client.removeChannel(channel);
      } catch {
        // Ignora erro ao remover canal durante cleanup
      }
    };
  } catch {
    return () => {};
  }
}

/**
 * Sincroniza as listas de lojas por vigência mensal no Supabase (configuração compartilhada).
 */
export async function syncMonthlyStoreListsInRepo(
  getClient: () => SupabaseClient,
  lists: Record<string, string[]>
): Promise<boolean> {
  try {
    const client = getClient();
    const { error } = await client.from('bills').upsert({
      id: '__monthly_store_lists_v1__',
      type: 'config',
      month: 'global',
      data: { lists },
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Busca as listas de lojas por vigência mensal armazenadas no Supabase.
 */
export async function fetchMonthlyStoreListsFromRepo(
  getClient: () => SupabaseClient
): Promise<Record<string, string[]> | null> {
  try {
    const client = getClient();
    const { data, error } = await client
      .from('bills')
      .select('data')
      .eq('id', '__monthly_store_lists_v1__')
      .maybeSingle();

    if (!error && data && data.data && data.data.lists) {
      return data.data.lists as Record<string, string[]>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Sincroniza a configuração independente por utilidade de lojas ocultas para o Técnico em Campo (TEC).
 */
export async function syncHiddenFromTechInRepo(
  getClient: () => SupabaseClient,
  payloadOrHiddenIds: HiddenFromTechPayload,
  legacyHiddenLucs: string[] = []
): Promise<boolean> {
  try {
    const client = getClient();
    const dataPayload = Array.isArray(payloadOrHiddenIds)
      ? { hiddenIds: payloadOrHiddenIds, hiddenLucs: legacyHiddenLucs }
      : payloadOrHiddenIds;

    const { error } = await client.from('bills').upsert({
      id: '__hidden_from_tech_v1__',
      type: 'config',
      month: 'global',
      data: dataPayload,
      updated_at: new Date().toISOString()
    }, { onConflict: 'id' });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Busca a configuração por utilidade de lojas ocultas para o Técnico em Campo (TEC).
 */
export async function fetchHiddenFromTechFromRepo(
  getClient: () => SupabaseClient
): Promise<HiddenFromTechResult | null> {
  try {
    const client = getClient();
    const { data, error } = await client
      .from('bills')
      .select('data')
      .eq('id', '__hidden_from_tech_v1__')
      .maybeSingle();

    if (!error && data && data.data) {
      const raw = data.data;
      if (raw.byUtility && typeof raw.byUtility === 'object') {
        const norm = (u: unknown) => {
          const parsed = SupabaseHiddenFromTechUtilitySchema.safeParse(u);
          return parsed.success
            ? parsed.data
            : { hiddenIds: [], hiddenLucs: [], hiddenContratos: [] };
        };
        return {
          version: 2,
          byUtility: {
            luz: norm(raw.byUtility.luz),
            agua: norm(raw.byUtility.agua),
            gas: norm(raw.byUtility.gas)
          },
          hiddenIds: [],
          hiddenLucs: []
        };
      }

      return {
        hiddenIds: Array.isArray(raw.hiddenIds) ? raw.hiddenIds : [],
        hiddenLucs: Array.isArray(raw.hiddenLucs) ? raw.hiddenLucs : []
      };
    }
    return null;
  } catch {
    return null;
  }
}
