import Dexie, { type Table } from 'dexie';
import type { DocumentKind, EmLevel, IcdCode, NoteStyle, Specialty } from '@libertino/contracts';

// Scribe visits, kept only in this browser and sealed with a key the browser won't hand out (AES-GCM, like the
// chat vault). The server never stores a transcript or a note.

export type NoteSection = { title: string; body: string };

export type Visit = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationMs: number;
  specialty: Specialty;
  noteStyle: NoteStyle;
  transcript: string;
  clinicianNotes: string;
  sections: NoteSection[];
  // The clinician's template the note was written with, if any (else noteStyle was used).
  templateId?: string;
  templateName?: string;
  codes?: IcdCode[];
  documents?: SavedDocument[];
  // Initials or a chart number, so a returning patient's visits can be found. Never a full name.
  patient?: string;
  // The summary of this patient's earlier visits, written before this one.
  previsit?: string;
  // The note as the scribe first wrote it, so the clinician's edits can be learned from.
  firstDraft?: NoteSection[];
  // The office visit level and the kind of patient it was picked for.
  em?: EmLevel | null;
  emPatient?: 'new' | 'established';
};

// A letter written from the visit, as the clinician last edited it.
export type SavedDocument = { id: string; kind: DocumentKind; title: string; body: string; createdAt: number };

export type VisitSummary = Pick<Visit, 'id' | 'title' | 'createdAt' | 'durationMs' | 'noteStyle' | 'templateName' | 'patient'> & {
  hasNote: boolean;
  codeCount: number;
  letterCount: number;
};

export type VisitVault = {
  list(): Promise<VisitSummary[]>;
  get(id: string): Promise<Visit | null>;
  save(visit: Visit): Promise<void>;
  remove(id: string): Promise<void>;
};

type KeyRecord = { id: 'device'; key: CryptoKey };
type VisitRecord = { id: string; updatedAt: number; iv: Uint8Array; data: ArrayBuffer };

class VisitDb extends Dexie {
  keys!: Table<KeyRecord, string>;
  visits!: Table<VisitRecord, string>;
  constructor(name: string) {
    super(name);
    this.version(1).stores({ keys: '&id', visits: '&id, updatedAt' });
  }
}

const KEY_BITS = 256;
const IV_BYTES = 12;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const openVisitVault = async (dbName = 'libertino-scribe'): Promise<VisitVault> => {
  const db = new VisitDb(dbName);
  await db.open();

  // Made once per browser. `add` refuses a second key, so two tabs racing on first use share the first one.
  const deviceKey = async (): Promise<CryptoKey> => {
    const stored = await db.keys.get('device');
    if (stored) return stored.key;
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: KEY_BITS }, false, ['encrypt', 'decrypt']);
    try {
      await db.keys.add({ id: 'device', key });
      return key;
    } catch {
      const winner = await db.keys.get('device');
      if (!winner) throw new Error('visit key unavailable');
      return winner.key;
    }
  };

  // A record that can't be opened (other key, damaged data) counts as missing.
  const open = async (record: VisitRecord, key: CryptoKey): Promise<Visit | null> => {
    try {
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: record.iv as BufferSource }, key, record.data);
      return JSON.parse(decoder.decode(plain)) as Visit;
    } catch {
      return null;
    }
  };

  const all = async () => {
    const records = await db.visits.orderBy('updatedAt').reverse().toArray();
    const key = await deviceKey();
    const visits = await Promise.all(records.map((record) => open(record, key)));
    return visits.filter((visit): visit is Visit => visit !== null).sort((a, b) => b.createdAt - a.createdAt);
  };

  return {
    async list() {
      return (await all()).map(({ id, title, createdAt, durationMs, noteStyle, templateName, sections, codes, documents, patient }) => ({
        id,
        title,
        patient,
        createdAt,
        durationMs,
        noteStyle,
        templateName,
        hasNote: sections.length > 0,
        codeCount: codes?.length ?? 0,
        letterCount: documents?.length ?? 0,
      }));
    },
    async get(id) {
      const record = await db.visits.get(id);
      return record ? open(record, await deviceKey()) : null;
    },
    async save(visit) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await deviceKey(), encoder.encode(JSON.stringify(visit)));
      await db.visits.put({ id: visit.id, updatedAt: visit.updatedAt, iv, data });
    },
    async remove(id) {
      await db.visits.delete(id);
    },
  };
};
