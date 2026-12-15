import { describe, expect, it } from 'vitest';
import { failureMessage, isBrokenStorage } from './storageFailure';

const named = (name: string, message: string) => Object.assign(new Error(message), { name });

describe('storage failure', () => {
  it('recognises a browser that cannot open its storage', () => {
    const chrome = named(
      'UnknownError',
      'Internal error opening backing store for indexedDB.open.',
    );
    expect(isBrokenStorage(chrome)).toBe(true);
    expect(failureMessage(chrome)).toContain('Delete data');
    expect(failureMessage(chrome)).toContain('API keys');
  });

  it('reports other errors plainly', () => {
    expect(isBrokenStorage(new Error('This is not a Virtuocity backup.'))).toBe(false);
    expect(failureMessage(new Error('boom'))).toBe('Something went wrong: Error: boom');
  });
});
