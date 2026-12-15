import { describe, expect, it } from 'vitest';
import { database } from './storage';

type Handler = (() => void) | null;
interface FakeRequest {
  result?: unknown;
  error: Error | null;
  onsuccess: Handler;
  onerror: Handler;
  onblocked: Handler;
  onupgradeneeded: Handler;
}

const fakeRequest = (): FakeRequest => ({
  error: null,
  onsuccess: null,
  onerror: null,
  onblocked: null,
  onupgradeneeded: null,
});

/** A factory whose open fails and whose delete ends as told; it counts its calls. */
function factory(deleteEnds: 'success' | 'blocked' = 'success') {
  const calls = { open: 0, delete: 0 };
  const later = (fn: () => void) => void setTimeout(fn, 0);
  const fake = {
    open: () => {
      calls.open += 1;
      const req = fakeRequest();
      later(() => {
        req.error = Object.assign(new Error('Internal error opening backing store'), {
          name: 'UnknownError',
        });
        req.onerror?.();
      });
      return req;
    },
    deleteDatabase: () => {
      calls.delete += 1;
      const req = fakeRequest();
      later(() => (deleteEnds === 'success' ? req.onsuccess?.() : req.onblocked?.()));
      return req;
    },
  };
  return { calls, factory: fake as unknown as IDBFactory };
}

describe('IndexedDB database', () => {
  it('tries again after a failed open instead of keeping the failure', async () => {
    const { calls, factory: f } = factory();
    const db = database(f);
    await expect(db.open()).rejects.toThrow('backing store');
    await expect(db.open()).rejects.toThrow('backing store');
    expect(calls.open).toBe(2);
  });

  it('deletes the database on reset, even when it never opened', async () => {
    const { calls, factory: f } = factory();
    const db = database(f);
    await expect(db.open()).rejects.toThrow();
    await db.reset();
    expect(calls.delete).toBe(1);
  });

  it('says so when another tab blocks the reset', async () => {
    const { factory: f } = factory('blocked');
    await expect(database(f).reset()).rejects.toThrow('another tab');
  });
});
