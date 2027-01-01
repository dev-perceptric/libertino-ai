import type { Creation, CreationKind, MakeRequest, StudioInfo, StudioModelInfo } from '@libertino/contracts';
import { randomUUID } from 'expo-crypto';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { useAccount } from './account';
import * as api from './api';
import { EMPTY_FORM, moved, withoutPicture, type Form } from './form';
import { modelName } from './words';

// Everything the screens share: the balance, the models, the gallery, and the chat. Its words are
// kept in memory only, so they're gone when the app closes.
const WORKING_POLL_MS = 4000;
const SIGNED_OUT = 'Please log in first.';

type Gallery = { creations: Creation[]; next: string | null };
type Forms = Record<CreationKind, Form>;
// One thing asked for in the chat. `creationId` comes once the server has started on it.
export type Turn = { key: string; kind: CreationKind; form: Form; model: string; creationId: string | null };
type Studio = {
  nameFor: (model: string | null | undefined) => string | null;
  info: StudioInfo | null; models: StudioModelInfo[]; gallery: Gallery | null; failed: boolean; forms: Forms; kind: CreationKind; turns: Turn[];
  setForm: (kind: CreationKind, change: Partial<Form>) => void;
  // Makes this kind the one in the chat box, bringing the words along.
  begin: (kind: CreationKind, change: Partial<Form>) => void;
  send: (kind: CreationKind, form: Form, model: string, request: MakeRequest) => Promise<void>;
  startOver: () => void;
  withToken: <T>(run: (token: string) => Promise<T>) => Promise<T>;
  refresh: () => Promise<void>; more: () => Promise<void>;
  upload: (uri: string) => Promise<Creation>; remove: (id: string) => Promise<void>;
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
  const [kind, setKind] = useState<CreationKind>('image');
  const [turns, setTurns] = useState<Turn[]>([]);
  const hasModels = useRef(false);
  // The id each request goes out with. It stays until an answer comes, so trying again can't make or charge twice.
  const attempts = useRef(new Map<string, string>());

  const withToken = useCallback(async <T,>(run: (token: string) => Promise<T>): Promise<T> => {
    const who = latest.current;
    const token = who.status === 'signed-in' ? await who.getToken() : null;
    if (!token) throw new Error(SIGNED_OUT);
    return run(token);
  }, []);

  const refresh = useCallback(async () => {
    const loadModels = async () => {
      if (hasModels.current) return;
      const list = await withToken(api.getModels);
      hasModels.current = true;
      setModels(list.models);
    };
    const loadGallery = async () => {
      const [studio, page] = await Promise.all([withToken(api.getStudio), withToken((t) => api.getCreations(t))]);
      setInfo(studio);
      // The newest page again, keeping the older ones people opened.
      setGallery((old) => {
        const at = old?.creations.findIndex((c) => c.id === page.creations.at(-1)?.id) ?? -1;
        return old && at >= 0 && at < old.creations.length - 1 ? { creations: [...page.creations, ...old.creations.slice(at + 1)], next: old.next } : page;
      });
    };
    const results = await Promise.allSettled([loadGallery(), loadModels()]);
    setFailed(results.some((r) => r.status === 'rejected'));
  }, [withToken]);

  useEffect(() => {
    if (!signedIn) return;
    void refresh();
    // Models come and go, so coming back to the app looks at the list again.
    const back = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      hasModels.current = false;
      void refresh();
    });
    const waiting = attempts.current;
    return () => {
      back.remove();
      // The next person on this phone starts from an empty app.
      hasModels.current = false;
      waiting.clear();
      setInfo(null); setGallery(null); setModels([]); setForms(NO_FORMS); setTurns([]); setKind('image');
    };
  }, [signedIn, refresh]);

  const working = gallery?.creations.some((c) => c.status === 'working') ?? false;
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => void refresh(), WORKING_POLL_MS);
    return () => clearInterval(timer);
  }, [working, refresh]);

  const add = useCallback((creation: Creation) => setGallery((old) => ({ creations: [creation, ...(old?.creations ?? []).filter((c) => c.id !== creation.id)], next: old?.next ?? null })), []);

  const make = useCallback(async (request: MakeRequest) => {
    const key = JSON.stringify(request);
    const id = attempts.current.get(key) ?? randomUUID();
    attempts.current.set(key, id);
    const { creation, creditsLeft } = await withToken((t) => api.make(t, { ...request, id })).catch((e: unknown) => {
      // It may have started before the connection dropped, so look.
      void refresh();
      throw e;
    });
    attempts.current.delete(key);
    add(creation);
    setInfo((old) => old && { ...old, credits: creditsLeft });
    return creation;
  }, [withToken, refresh, add]);

  const value = useMemo<Studio>(() => ({
    info, models, gallery, failed, forms, kind, turns, withToken, refresh,
    begin: (to, change) => { setForms((old) => moved(old, kind, to, change)); setKind(to); },
    startOver: () => { setTurns([]); setForms((old) => ({ ...old, [kind]: { ...old[kind], prompt: '', picture: null } })); },
    send: async (what, form, model, request) => {
      const key = randomUUID();
      const who = latest.current;
      setTurns((old) => [...old, { key, kind: what, form, model, creationId: null }]);
      setForms((old) => ({ ...old, [what]: { ...old[what], prompt: '', picture: null } }));
      try {
        const { id } = await make(request);
        setTurns((old) => old.map((t) => (t.key === key ? { ...t, creationId: id } : t)));
      } catch (e) {
        setTurns((old) => old.filter((t) => t.key !== key));
        // The words go back in the box, unless something new is there or someone else has logged in.
        const same = who.status === 'signed-in' && latest.current.status === 'signed-in' && who.userId === latest.current.userId;
        if (same) setForms((old) => (old[what].prompt ? old : { ...old, [what]: { ...old[what], prompt: form.prompt, picture: form.picture } }));
        throw e;
      }
    },
    nameFor: (id) => models.find((m) => m.id === id)?.name ?? modelName(id),
    setForm: (of, change) => setForms((old) => ({ ...old, [of]: { ...old[of], ...change } })),
    more: async () => {
      if (!gallery?.next) return;
      const page = await withToken((t) => api.getCreations(t, gallery.next ?? undefined));
      setGallery({ creations: [...gallery.creations, ...page.creations], next: page.next });
    },
    upload: async (uri) => {
      const creation = await withToken((t) => api.upload(t, uri));
      add(creation);
      return creation;
    },
    remove: async (id) => {
      await withToken((t) => api.removeCreation(t, id));
      setGallery((old) => old && { ...old, creations: old.creations.filter((c) => c.id !== id) });
      setForms((old) => withoutPicture(old, id));
    },
  }), [info, models, gallery, failed, forms, kind, turns, withToken, refresh, add, make]);
  return <StudioContext value={value}>{children}</StudioContext>;
}
