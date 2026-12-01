import { z } from 'zod';

/**
 * Schemas Zod para validação de linhas retornadas pelo Supabase PostgreSQL
 * na fronteira de rede (stores, bills, meter_photos, configs).
 */

export const SupabaseStoreRowSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  luc: z.union([z.string(), z.number()]).transform(String),
  contrato: z.union([z.string(), z.number()]).nullable().optional(),
  name: z.union([z.string(), z.number()]).transform(String),
  route_order: z.union([z.number(), z.string()]).nullable().optional(),
  meter_number: z.union([z.string(), z.number()]).nullable().optional(),
  active: z.boolean().nullable().optional(),
  deactivated_at: z.string().nullable().optional(),
  deactivation_reason: z.string().nullable().optional(),
  uses_luz: z.boolean().nullable().optional(),
  uses_agua: z.boolean().nullable().optional(),
  uses_gas: z.boolean().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

export type SupabaseStoreRow = z.infer<typeof SupabaseStoreRowSchema>;

export const SupabaseMeterPhotoRowSchema = z.object({
  id: z.string(),
  type: z.enum(['luz', 'agua', 'gas']),
  month: z.string(),
  store_id: z.string(),
  store_name: z.string(),
  luc: z.string(),
  reading_value: z.union([z.number(), z.string()]).nullable().optional(),
  photo_data_url: z.string(),
  captured_at: z.string(),
  note: z.string().nullable().optional(),
});

export type SupabaseMeterPhotoRow = z.infer<typeof SupabaseMeterPhotoRowSchema>;

export const SupabaseBillRowSchema = z.object({
  id: z.string(),
  type: z.string().optional(),
  month: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});

export type SupabaseBillRow = z.infer<typeof SupabaseBillRowSchema>;

export const SupabaseRealtimeRecordSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  type: z.string().optional(),
});

export const SupabaseHiddenFromTechUtilitySchema = z.object({
  hiddenIds: z.array(z.union([z.string(), z.number()]).transform(String)).catch([]),
  hiddenLucs: z.array(z.union([z.string(), z.number()]).transform(String)).catch([]),
  hiddenContratos: z.array(z.union([z.string(), z.number()]).transform(String)).catch([]),
});

export type SupabaseHiddenFromTechUtility = z.infer<typeof SupabaseHiddenFromTechUtilitySchema>;
