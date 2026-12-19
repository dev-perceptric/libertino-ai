import { z } from 'zod';
import { DOCUMENT_KINDS, NOTE_STYLES, SPECIALTIES } from '@libertino/contracts';
import type { Visit, VisitVault } from './visitVault';

// A backup of every visit on this device as one JSON file, and restoring it on this or another browser. Visits
// live only in the browser, so this file is the clinician's only copy outside it.

const BACKUP_APP = 'libertino-scribe';
const BACKUP_VERSION = 1;

const kinds = DOCUMENT_KINDS.map((kind) => kind.id) as [string, ...string[]];
const styles = NOTE_STYLES.map((style) => style.id) as [string, ...string[]];

const VisitSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  durationMs: z.number(),
  specialty: z.enum(SPECIALTIES as unknown as [string, ...string[]]),
  noteStyle: z.enum(styles),
  transcript: z.string(),
  clinicianNotes: z.string(),
  sections: z.array(z.object({ title: z.string(), body: z.string() })),
  templateId: z.string().optional(),
  templateName: z.string().optional(),
  codes: z.array(z.object({ code: z.string(), description: z.string(), why: z.string().optional() })).optional(),
  documents: z
    .array(z.object({ id: z.string(), kind: z.enum(kinds), title: z.string(), body: z.string(), createdAt: z.number() }))
    .optional(),
  patient: z.string().optional(),
  previsit: z.string().optional(),
  firstDraft: z.array(z.object({ title: z.string(), body: z.string() })).optional(),
  em: z.object({ code: z.string(), description: z.string(), why: z.string().optional() }).nullable().optional(),
  emPatient: z.enum(['new', 'established']).optional(),
});

const BackupSchema = z.object({
  app: z.literal(BACKUP_APP),
  version: z.literal(BACKUP_VERSION),
  exportedAt: z.string(),
  visits: z.array(z.unknown()),
});

const INDENT = 2;

export const makeBackup = (visits: readonly Visit[], now = new Date()) =>
  JSON.stringify({ app: BACKUP_APP, version: BACKUP_VERSION, exportedAt: now.toISOString(), visits }, null, INDENT);

export type ReadBackup = { visits: Visit[]; skipped: number } | { error: 'not_backup' };

// The visits in a backup file. Visits that don't look right are skipped and counted, never half-saved.
export const readBackup = (text: string): ReadBackup => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { error: 'not_backup' };
  }
  const backup = BackupSchema.safeParse(parsed);
  if (!backup.success) return { error: 'not_backup' };
  const checked = backup.data.visits.map((item) => VisitSchema.safeParse(item));
  const visits = checked.flatMap((result) => (result.success ? [result.data as Visit] : []));
  return { visits, skipped: checked.length - visits.length };
};

// Every visit on this device, in full.
export const allVisits = async (vault: VisitVault) => {
  const summaries = await vault.list();
  const visits = await Promise.all(summaries.map((summary) => vault.get(summary.id)));
  return visits.filter((visit): visit is Visit => visit !== null);
};

// Saves visits from a backup. A visit already here is only replaced by a newer copy of itself.
export const restoreVisits = async (vault: VisitVault, visits: readonly Visit[]) => {
  const results = await Promise.all(
    visits.map(async (visit) => {
      const here = await vault.get(visit.id);
      if (here && here.updatedAt >= visit.updatedAt) return false;
      await vault.save(visit);
      return true;
    }),
  );
  return results.filter(Boolean).length;
};
