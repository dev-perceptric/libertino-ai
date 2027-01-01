import { MAX_PROMPT, type CreationKind, type MakeRequest, type StudioModelInfo } from '@libertino/contracts';

// What someone has put in the chat box. Choices a model doesn't have are left out, so switching models always works.
export type Choices = { aspect?: string; resolution?: string; quality?: string; seconds?: number; voice?: string; sound: boolean };
export type Form = { prompt: string; model: string | null; picture: string | null; choices: Choices };

export const EMPTY_FORM: Form = { prompt: '', model: null, picture: null, choices: { sound: true } };

export const modelFor = (models: StudioModelInfo[], kind: CreationKind, wanted: string | null, hasPicture: boolean): StudioModelInfo | null => {
  const some = models.filter((m) => m.kind === kind);
  const able = some.filter((m) => (hasPicture ? m.maxPictures > 0 : !m.needsPicture));
  return some.find((m) => m.id === wanted) ?? able.find((m) => m.isDefault) ?? able[0] ?? null;
};

const kept = <T>(wanted: T | undefined, offered: T[]): T | undefined => (wanted !== undefined && offered.includes(wanted) ? wanted : undefined);

// Going on with something else, or with another model. The words come along, and so does the picture where one fits.
export const moved = (forms: Record<CreationKind, Form>, from: CreationKind, to: CreationKind, change: Partial<Form>): Record<CreationKind, Form> => {
  if (from === to) return { ...forms, [to]: { ...forms[to], ...change } };
  const { prompt, picture } = forms[from];
  const fits = to === 'image' || to === 'video';
  return { ...forms, [from]: { ...forms[from], prompt: '', picture: null }, [to]: { ...forms[to], prompt, picture: fits ? picture : null, ...change } };
};

// The choices a model offers, in a few words for a button. Null when it has none.
export const choicesIn = (model: StudioModelInfo, { aspect, resolution, quality, seconds, voice }: Choices): string | null => {
  const offered = [model.aspects, model.resolutions, model.qualities, model.seconds, model.voices].some((o) => o.length > 0) || (model.kind === 'video' && model.sound);
  if (!offered) return null;
  const chosen = [kept(aspect, model.aspects), kept(resolution, model.resolutions), kept(quality, model.qualities), kept(seconds, model.seconds), kept(voice, model.voices)];
  return chosen.flatMap((c) => (c === undefined ? [] : [typeof c === 'number' ? `${c} sec` : c.charAt(0).toUpperCase() + c.slice(1)])).join(', ') || 'Options';
};

// A deleted picture leaves every form that was going to start from it.
export const withoutPicture = <K extends string>(forms: Record<K, Form>, id: string): Record<K, Form> =>
  Object.fromEntries(Object.entries<Form>(forms).map(([kind, form]) => [kind, form.picture === id ? { ...form, picture: null } : form])) as Record<K, Form>;

export const requestFor = (kind: CreationKind, form: Form, model: StudioModelInfo | null): MakeRequest => {
  const { choices } = form;
  const shared = { prompt: form.prompt.trim(), model: model?.id };
  if (kind === 'song') return { kind, ...shared };
  if (kind === 'voice') return { kind, ...shared, voice: kept(choices.voice, model?.voices ?? []) };
  const look = {
    aspect: kept(choices.aspect, model?.aspects ?? []), resolution: kept(choices.resolution, model?.resolutions ?? []),
    pictures: form.picture && model && model.maxPictures > 0 ? [form.picture] : undefined,
  };
  if (kind === 'image') return { kind, ...shared, ...look, quality: kept(choices.quality, model?.qualities ?? []) };
  return { kind, ...shared, ...look, seconds: kept(choices.seconds, model?.seconds ?? []), sound: model?.sound ? choices.sound : undefined };
};

// A price only needs the words when they set it, so for everything but a voice they stay on the phone.
export const quoteFor = (request: MakeRequest): MakeRequest => (request.kind === 'voice' ? request : { ...request, prompt: '' });

// What still has to happen before something can be made, in words to show. Null when it's ready.
export const missingFrom = (kind: CreationKind, form: Form, model: StudioModelInfo | null): string | null => {
  if (!model) return 'Loading the models…';
  if (model.needsPicture && !form.picture) return `${model.name} needs a picture to work from.`;
  if (form.picture && (kind === 'image' || kind === 'video') && model.maxPictures === 0) return `${model.name} works from words only.`;
  if (!form.prompt.trim()) return kind === 'voice' ? 'Add the words to read.' : 'Describe what you’d like.';
  return form.prompt.length > MAX_PROMPT[kind] ? 'That’s a little too long.' : null;
};
