import type { StudioModelInfo } from '@libertino/contracts';
import { describe, expect, it } from 'vitest';
import { choicesIn, EMPTY_FORM, missingFrom, modelFor, moved, quoteFor, requestFor, withoutPicture, type Form } from './form';

const model = (over: Partial<StudioModelInfo>): StudioModelInfo => ({
  id: 'a/one', kind: 'video', name: 'One', maker: 'A', about: '', from: 5, keepsNothing: true, isDefault: false, resolutions: ['720p', '1080p'], aspects: ['16:9', '9:16'],
  qualities: [], seconds: [4, 8], voices: [], sound: true, maxPictures: 1, needsPicture: false, ...over,
});
const form = (over: Partial<Form>): Form => ({ ...EMPTY_FORM, prompt: 'A boat', ...over });

describe('choosing a model', () => {
  const words = model({ id: 'a/words', maxPictures: 0, isDefault: true });
  const picture = model({ id: 'a/picture', needsPicture: true });
  it('starts with the usual one, unless a picture needs another', () => {
    expect(modelFor([picture, words], 'video', null, false)?.id).toBe('a/words');
    expect(modelFor([picture, words], 'video', null, true)?.id).toBe('a/picture');
  });
  it('keeps the chosen one and never takes one of another kind', () => {
    expect(modelFor([picture, words], 'video', 'a/picture', false)?.id).toBe('a/picture');
    expect(modelFor([picture, words], 'song', 'a/picture', false)).toBeNull();
  });
});

describe('what is sent', () => {
  it('leaves out choices the model doesn’t have', () => {
    const choices = { aspect: '9:16', resolution: '4K', seconds: 8, sound: false };
    expect(requestFor('video', form({ choices }), model({}))).toMatchObject({ aspect: '9:16', resolution: undefined, seconds: 8, sound: false });
  });
  it('sends a picture only to a model that takes one', () => {
    expect(requestFor('video', form({ picture: 'p1' }), model({}))).toMatchObject({ pictures: ['p1'] });
    expect(requestFor('video', form({ picture: 'p1' }), model({ maxPictures: 0 }))).toMatchObject({ pictures: undefined });
  });
  it('asks for a price without the words, except for a voice', () => {
    expect(quoteFor(requestFor('video', form({}), model({}))).prompt).toBe('');
    expect(quoteFor(requestFor('voice', form({}), model({ kind: 'voice' }))).prompt).toBe('A boat');
  });
});

describe('going on with something else', () => {
  const none = { image: EMPTY_FORM, video: EMPTY_FORM, voice: EMPTY_FORM, song: EMPTY_FORM };
  it('brings the words, and the picture only where one fits', () => {
    const forms = { ...none, image: form({ picture: 'p1', model: 'a/image' }) };
    const video = moved(forms, 'image', 'video', {});
    expect([video.video.prompt, video.video.picture, video.image.prompt, video.image.model]).toEqual(['A boat', 'p1', '', 'a/image']);
    expect(moved(forms, 'image', 'song', {}).song).toMatchObject({ prompt: 'A boat', picture: null });
    expect(moved(forms, 'image', 'video', { picture: 'p2' }).video.picture).toBe('p2');
  });
  it('keeps everything else when only the model changes', () => {
    expect(moved({ ...none, image: form({}) }, 'image', 'image', { model: 'b' }).image).toEqual(form({ model: 'b' }));
  });
});

describe('the options button', () => {
  it('says what was chosen, and is gone when there is nothing to choose', () => {
    expect(choicesIn(model({}), { sound: true })).toBe('Options');
    expect(choicesIn(model({}), { aspect: '9:16', resolution: '4K', seconds: 8, sound: true })).toBe('9:16, 8 sec');
    expect(choicesIn(model({ kind: 'song', aspects: [], resolutions: [], seconds: [], sound: false }), { sound: true })).toBeNull();
  });
});

describe('a deleted picture', () => {
  it('leaves the forms that used it, and only those', () => {
    const forms = { image: form({ picture: 'p2' }), video: form({ picture: 'p1' }) };
    expect(withoutPicture(forms, 'p1')).toEqual({ image: forms.image, video: form({ picture: null }) });
  });
});

describe('what is missing', () => {
  it('asks for words, a picture, or another model', () => {
    expect(missingFrom('video', form({}), model({}))).toBeNull();
    expect(missingFrom('video', form({ prompt: '  ' }), model({}))).toContain('Describe');
    expect(missingFrom('video', form({}), model({ needsPicture: true }))).toContain('needs a picture');
    expect(missingFrom('video', form({ picture: 'p1' }), model({ maxPictures: 0 }))).toContain('words only');
  });
});
