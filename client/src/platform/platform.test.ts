import { describe, expect, it } from 'vitest';
import {
  ApiRequestError, clearSession, forgetStoredSession, initSession, isTransientError,
  saveSession, session, type TokenPair,
} from '../api/auth';
import { memoryTokenStore } from '../pages/memoryStore';
import { magicTokenFrom } from './links';
import { importMovedStorage } from './move';
import type { TokenStore } from './tokenStore';

function memoryStore(initial: Record<string, string> = {}): TokenStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    get: (key) => Promise.resolve(data[key] ?? null),
    set: (key, value) => { data[key] = value; return Promise.resolve(); },
    remove: (key) => { delete data[key]; return Promise.resolve(); },
  };
}

const pair: TokenPair = {
  access_token: 'access', refresh_token: 'refresh', expires_in: 900, user_id: 'u1', is_guest: true,
};

describe('magic links on Android', () => {
  it('takes the token only from the /login path', () => {
    expect(magicTokenFrom('https://game.example.com/login?token=abc%2B1')).toBe('abc+1');
    expect(magicTokenFrom('https://game.example.com/login/?token=abc')).toBe('abc');
    expect(magicTokenFrom('https://game.example.com/?token=abc')).toBeNull();
    expect(magicTokenFrom('https://game.example.com/login')).toBeNull();
    expect(magicTokenFrom('not a url')).toBeNull();
  });
});

describe('session token store', () => {
  it('restores, saves and clears the session through the platform store', async () => {
    const store = memoryStore({ 'wasteland.auth.v1': JSON.stringify(pair) });
    await initSession(store);
    expect(session()?.user_id).toBe('u1');

    saveSession({ ...pair, user_id: 'u2' });
    await Promise.resolve();
    expect(JSON.parse(store.data['wasteland.auth.v1']!)).toMatchObject({ user_id: 'u2' });

    clearSession();
    await Promise.resolve();
    expect(session()).toBeNull();
    expect(store.data['wasteland.auth.v1']).toBeUndefined();
  });

  it('treats a damaged or unreadable session as signed out', async () => {
    await initSession(memoryStore({ 'wasteland.auth.v1': '{broken' }));
    expect(session()).toBeNull();
    await initSession({ ...memoryStore(), get: () => Promise.reject(new Error('io')) });
    expect(session()).toBeNull();
  });
});

describe('Telegram login polling', () => {
  it('survives connection loss and server trouble but not a rejected request', () => {
    for (const status of [0, 429, 500, 503]) {
      expect(isTransientError(new ApiRequestError(status, ''))).toBe(true);
    }
    for (const status of [400, 401, 404]) {
      expect(isTransientError(new ApiRequestError(status, ''))).toBe(false);
    }
    expect(isTransientError(new Error('bug'))).toBe(false);
  });
});

describe('account deletion page', () => {
  it('forgets only the session of the deleted account', async () => {
    const store = memoryStore({ 'wasteland.auth.v1': JSON.stringify(pair) });
    await forgetStoredSession(store, 'other');
    expect(store.data['wasteland.auth.v1']).toBeDefined();
    await forgetStoredSession(store, pair.user_id);
    expect(store.data['wasteland.auth.v1']).toBeUndefined();
  });

  it('keeps its sign-in apart from the game session', async () => {
    const game = memoryStore({ 'wasteland.auth.v1': JSON.stringify(pair) });
    await initSession(game);
    expect(session()?.user_id).toBe('u1');
    await initSession(memoryTokenStore());
    expect(session()).toBeNull();
    saveSession({ ...pair, user_id: 'u2' });
    expect(JSON.parse(game.data['wasteland.auth.v1']!).user_id).toBe('u1');
  });
});

describe('move from the old domain', () => {
  function storage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
  }
  // The same encoding as deploy/moved/move.js.
  const carried = (data: Record<string, unknown>) => `#move=${encodeURIComponent(JSON.stringify(data))}`;

  it('takes the session and settings once into an empty browser', () => {
    const target = storage();
    const hash = carried({ 'wasteland.auth.v1': JSON.stringify(pair), 'wasteland.settings.v1': '{"music":0.5}', other: 'x' });
    expect(importMovedStorage(hash, target)).toBe(2);
    expect(JSON.parse(target.data.get('wasteland.auth.v1')!)).toMatchObject({ user_id: pair.user_id });
    expect(target.data.has('other')).toBe(false);
  });

  it('never replaces a session the new domain already has', () => {
    const target = storage({ 'wasteland.auth.v1': 'mine' });
    expect(importMovedStorage(carried({ 'wasteland.auth.v1': 'theirs', 'wasteland.tempo.v1': '1' }), target)).toBe(0);
    expect(target.data.get('wasteland.auth.v1')).toBe('mine');
    expect(target.data.has('wasteland.tempo.v1')).toBe(false);
  });

  it('ignores other fragments and broken data', () => {
    const target = storage();
    expect(importMovedStorage('#help', target)).toBe(0);
    expect(importMovedStorage('#move=%E0%A4%A', target)).toBe(0);
    expect(importMovedStorage('#move=%5B1%5D', target)).toBe(0);
    expect(importMovedStorage(carried({ 'wasteland.auth.v1': 5 }), target)).toBe(0);
    expect(target.data.size).toBe(0);
  });
});
