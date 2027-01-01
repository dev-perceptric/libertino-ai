import type { Creation, CreationKind, MakeRequest, StudioInfo, StudioModelInfo } from '@libertino/contracts';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useAccount } from './account';
import * as api from './api';
import { EMPTY_FORM, type Form } from './form';
import { modelName } from './words';

// Everything the screens share: the balance, the models, the gallery, and what's typed on the make screen. The words are
// kept in memory only, so they're gone when the app closes.
const WORKING_POLL_MS = 4000;
const SIGNED_OUT = 'Please log in first.';

type Gallery = { creations: Creation[]; next: string | null };
type Forms = Record<CreationKind, Form>;
type Studio = {
  nameFor: (model: string | null | undefined) => string | null;
  info: StudioInfo | null; models: StudioModelInfo[]; gallery: Gallery | null; failed: boolean; forms: Forms;
  setForm: (kind: CreationKind, change: Partial<Form>) => void;
  withToken: <T>(run: (token: string) => Promise<T>) => Promise<T>;
  refresh: () => Promise<void>; more: () => Promise<void>;
  make: (request: MakeRequest) => Promise<Creation>; upload: (uri: string) => Promise<Creation>; remove: (id: string) => Promise<void>;
};

const NO_FORMS: Forms = { image: EMPTY_FORM, video: EMPTY_FORM, voice: EMPTY_FORM, song: EMPTY_FORM };
const StudioContext = createContext<Studio | null>(null);
export const useStudio = (): Studio => {
  const studio = use(StudioContext);
  if (!studio) throw new Error('useStudio needs StudioProvider');
  return studio;
};

export function StudioProvider({ children }: { children: ReactNode }) {
  const account = useAccount();
  const signedIn = account.status === 'signed-in';
  const latest = useRef(account);
  useEffect(() => { latest.current = account; });
  const [info, setInfo] = useState<StudioInfo | null>(null);
  const [models, setModels] = useState<StudioModelInfo[]>([]);
  const [gallery, setGallery] = useState<Gallery | null>(null);
  const [failed, setFailed] = useState(false);
  const [forms, setForms] = useState(NO_FORMS);

  const withToken = useCallback(async <T,>(run: (token: string) => Promise<T>): Promise<T> => {
    const who = latest.current;
    const token = who.status === 'signed-in' ? await who.getToken() : null;
    if (!token) throw new Error(SIGNED_OUT);
    return run(token);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [studio, page] = await Promise.all([withToken(api.getStudio), withToken((t) => api.getCreations(t))]);
      setInfo(studio);
      // The newest page again, keeping the older ones people opened.
      setGallery((old) => {
        const at = old?.creations.findIndex((c) => c.id === page.creations.at(-1)?.id) ?? -1;
        return old && at >= 0 && at < old.creations.length - 1 ? { creations: [...page.creations, ...old.creations.slice(at + 1)], next: old.next } : page;
      });
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [withToken]);

  useEffect(() => {
    if (!signedIn) return;
    const open = async () => {
      await Promise.all([refresh(), withToken(api.getModels).then((list) => setModels(list.models), () => setFailed(true))]);
    };
    void open();
    const back = AppState.addEventListener('change', (state) => { if (state === 'active') void open(); });
    return () => {
      back.remove();
      // The next person on this phone starts from an empty app.
      setInfo(null); setGallery(null); setModels([]); setForms(NO_FORMS);
    };
  }, [signedIn, refresh, withToken]);

  const working = gallery?.creations.some((c) => c.status === 'working') ?? false;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void refresh(), WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  const add = useCallback((creation: Creation) => setGallery((old) => ({ creations: [creation, ...(old?.creations ?? []).filter((c) => c.id !== creation.id)], next: old?.next ?? null })), []);

  const value = useMemo<Studio>(() => ({
    info, models, gallery, failed, forms, withToken, refresh,
    nameFor: (id) => models.find((m) => m.id === id)?.name ?? modelName(id),
    setForm: (kind, change) => setForms((old) => ({ ...old, [kind]: { ...old[kind], ...change } })),
    more: async () => {
      if (!gallery?.next) return;
      const page = await withToken((t) => api.getCreations(t, gallery.next ?? undefined));
      setGallery({ creations: [...gallery.creations, ...page.creations], next: page.next });
    },
    make: async (request) => {
      const { creation, creditsLeft } = await withToken((t) => api.make(t, request));
      add(creation);
      setInfo((old) => old && { ...old, credits: creditsLeft });
      return creation;
    },
    upload: async (uri) => {
      const creation = await withToken((t) => api.upload(t, uri));
      add(creation);
      return creation;
    },
    remove: async (id) => {
      await withToken((t) => api.removeCreation(t, id));
      setGallery((old) => old && { ...old, creations: old.creations.filter((c) => c.id !== id) });
    },
  }), [info, models, gallery, failed, forms, withToken, refresh, add]);
  return <StudioContext value={value}>{children}</StudioContext>;
}
