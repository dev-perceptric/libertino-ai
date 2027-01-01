import type { Creation, SocialAccount } from '@libertino/contracts';
import { describe, expect, it } from 'vitest';
import { canPost, hintFor, missingFrom, takesTitle, type Draft } from './post';

const accounts: SocialAccount[] = [{ id: 'i', network: 'instagram', name: 'a' }, { id: 'x', network: 'x', name: 'b' }, { id: 'y', network: 'youtube', name: 'c' }];
const draft = (more: Partial<Draft>): Draft => ({ caption: 'Hi', accounts: ['x'], creations: [], title: '', at: null, ...more });
const made = (kind: Creation['kind'], more: Partial<Creation> = {}) => ({ id: kind, kind, status: 'done', url: 'https://x', ...more }) as Creation;

describe('a post', () => {
  it('says what is missing', () => {
    expect(missingFrom(draft({ accounts: [] }), accounts, [])).toBe('Choose at least one account.');
    expect(missingFrom(draft({ accounts: ['gone'] }), accounts, [])).toBe('Choose at least one account.');
    expect(missingFrom(draft({ accounts: ['i', 'x'] }), accounts, [])).toBe('Instagram posts need a picture or a video.');
    expect(missingFrom(draft({ accounts: ['y'] }), accounts, [made('image')])).toBe('YouTube posts need a video.');
    expect(missingFrom(draft({ caption: ' ' }), accounts, [])).toContain('Write something');
    expect(missingFrom(draft({}), accounts, [])).toBeNull();
    expect(missingFrom(draft({ caption: '', accounts: ['i', 'y'] }), accounts, [made('video')])).toBeNull();
  });
  it('mentions a long caption only when it goes to X', () => {
    expect(hintFor(draft({ caption: 'a'.repeat(281) }), accounts)).toContain('280');
    expect(hintFor(draft({ caption: 'a'.repeat(281), accounts: ['i'] }), accounts)).toBeNull();
  });
  it('takes finished pictures and videos, and a title where one is shown', () => {
    expect([made('image'), made('video'), made('song'), made('image', { status: 'working' }), made('image', { url: null })].map(canPost)).toEqual([true, true, false, false, false]);
    expect(takesTitle([accounts[2]])).toBe(true);
    expect(takesTitle([accounts[0], accounts[1]])).toBe(false);
  });
});
