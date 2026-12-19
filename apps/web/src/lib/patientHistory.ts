import { MAX_PRIOR_NOTES, type PriorNote } from '@libertino/contracts';
import { noteAsText } from './noteSections';
import type { Visit, VisitSummary, VisitVault } from './visitVault';

// A returning patient's earlier visits, found by the initials or chart number the clinician gave them.

// "JD 1042" and " jd  1042 " are the same patient.
export const patientKey = (patient: string | undefined) => (patient ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).join(' ');

// The patients seen on this device, each once, most recent first.
export const knownPatients = (summaries: readonly VisitSummary[]): string[] =>
  summaries.reduce<string[]>((list, summary) => {
    const label = summary.patient?.trim();
    if (!label || list.some((have) => patientKey(have) === patientKey(label))) return list;
    return [...list, label];
  }, []);

// This patient's earlier visits that have a note, newest first, leaving out the visit being written.
export const earlierVisits = (summaries: readonly VisitSummary[], patient: string, exceptId?: string): VisitSummary[] => {
  const key = patientKey(patient);
  if (!key) return [];
  return summaries
    .filter((summary) => summary.hasNote && summary.id !== exceptId && patientKey(summary.patient) === key)
    .sort((a, b) => b.createdAt - a.createdAt);
};

const noteDate = (at: number) => new Date(at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });

// The newest few earlier notes, as the pre-visit summary takes them.
export const priorNotes = async (vault: VisitVault, earlier: readonly VisitSummary[]): Promise<PriorNote[]> => {
  const visits = await Promise.all(earlier.slice(0, MAX_PRIOR_NOTES).map((summary) => vault.get(summary.id)));
  return visits
    .filter((visit): visit is Visit => visit !== null && visit.sections.length > 0)
    .map((visit) => ({ date: noteDate(visit.createdAt), note: noteAsText(visit.sections) }));
};
