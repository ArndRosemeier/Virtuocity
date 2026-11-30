import { describe, expect, it } from 'vitest';
import type { Actor } from './actor';
import { coreModule } from './core-module';
import { ModuleHost, loadModules } from './module';
import { textContent } from './output';
import type { ModelProvider } from './provider';
import { SessionRuntime } from './runtime';
import type { Skill } from './skill';

/** A provider that never answers, like a stuck model, until the call is aborted. */
const stuck: ModelProvider = {
  id: 'stuck',
  name: 'Fake',
  ready: () => true,
  complete: ({ signal }) =>
    new Promise((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }),
};

/** A provider that streams a few words, then never sends its finish signal. */
const hanging: ModelProvider = {
  id: 'hanging',
  name: 'Fake',
  ready: () => true,
  complete: ({ signal, onText }) =>
    new Promise((_resolve, reject) => {
      onText?.('Once upon ');
      onText?.('a time.');
      signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }),
};

const talker: Skill = {
  id: 'talker',
  name: 'Talker',
  backing: 'llm',
  takeTurn: async (ctx) => {
    const { text } = await ctx.complete({ modality: 'text', messages: [] });
    await ctx.post(textContent(text));
  },
};

const bard: Actor = {
  id: 'bard',
  controller: 'ai',
  personality: { name: 'Bard', description: '' },
  skillIds: ['talker'],
};

function setup(model = 'stuck') {
  const host = loadModules(new ModuleHost(), [coreModule]);
  host.skills.register(talker);
  host.providers.register(stuck);
  host.providers.register(hanging);
  return new SessionRuntime({
    host,
    modelDefaults: () => ({ text: `${model}:model` }),
  });
}

describe('stopping a turn', () => {
  it('aborts a stuck model call and ends the turn quietly, posting nothing', async () => {
    const session = setup();
    await session.join(bard);
    const turn = session.runTurn('bard');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(session.speaking).toBe('bard');
    await session.stop();
    await expect(turn).resolves.toBeUndefined();
    expect(session.speaking).toBeUndefined();
    expect(session.transcript()).toHaveLength(0);
    expect(session.calls.list()[0]?.status).toBe('cancelled');
  });

  it('keeps what streamed before Stop as a normal post', async () => {
    const session = setup('hanging');
    await session.join(bard);
    const turn = session.runTurn('bard');
    await new Promise((resolve) => setTimeout(resolve, 0));
    await session.stop();
    await turn;
    const posted = session.transcript();
    expect(posted).toHaveLength(1);
    expect(posted[0]?.actorId).toBe('bard');
    expect(posted[0]?.text).toBe('Once upon a time.');
    expect(session.calls.list()[0]?.status).toBe('cancelled');
  });

  it('fails a stopped background call even when text streamed', async () => {
    const session = setup('hanging');
    const abort = new AbortController();
    const call = session.assist({ modality: 'text', messages: [], signal: abort.signal }, 'test');
    await new Promise((resolve) => setTimeout(resolve, 0));
    abort.abort();
    await expect(call).rejects.toThrow('aborted');
  });
});
