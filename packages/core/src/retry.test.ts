import { describe, expect, it } from 'vitest';
import type { Actor } from './actor';
import { coreModule } from './core-module';
import { ModuleHost, loadModules } from './module';
import { textContent } from './output';
import { retryMessage, retryable } from './retry';
import { SessionRuntime } from './runtime';
import { firstStep } from './session-events';
import type { Skill } from './skill';

function setup(hiddenOpening = false) {
  let take = 0;
  let roll = 0;
  const counting: Skill = {
    id: 'counting',
    name: 'Counting',
    backing: 'code',
    takeTurn: async (ctx) => {
      const opening = ctx.transcript[0]?.text;
      const prefix = opening?.startsWith('roll ') ? `${opening} -> ` : '';
      await ctx.post(textContent(`${prefix}take ${++take}`));
    },
  };
  const opener: Skill = {
    id: 'opener',
    name: 'Opener',
    backing: 'code',
    listensTo: [firstStep.type],
    onEvent: async (_event, ctx) => {
      await ctx.post(
        textContent(`roll ${++roll}`),
        undefined,
        hiddenOpening ? { hiddenFrom: ['user'] } : {},
      );
    },
  };
  const host = loadModules(new ModuleHost(), [coreModule]);
  host.skills.register(counting);
  host.skills.register(opener);
  return new SessionRuntime({
    host,
    modelDefaults: () => ({}),
  });
}

const bard: Actor = {
  id: 'bard',
  controller: 'ai',
  personality: { name: 'Bard', description: '' },
  skillIds: ['counting'],
};
const premise: Actor = {
  id: 'premise',
  controller: 'ai',
  personality: { name: 'Premise', description: '' },
  skillIds: ['opener'],
};
const lines = (session: SessionRuntime, perspective?: string) =>
  session.transcript(perspective).map((m) => m.text);

describe('retrying a message', () => {
  it('drops the message and everything after it, then lets its author answer again', async () => {
    const session = setup();
    await session.join(bard);
    await session.post('user', textContent('hello'));
    await session.runTurn('bard');
    const [, first] = session.transcript();
    await session.post('user', textContent('and then?'));
    await session.runTurn('bard');
    await retryMessage(session, first?.id ?? '');
    expect(lines(session)).toEqual(['hello', 'take 3']);
  });

  it('is only offered for messages of actors that take turns or open the session', async () => {
    const session = setup();
    await session.join(bard);
    const mine = await session.post('user', textContent('hello'));
    await session.runTurn('bard');
    const reply = session.transcript()[1];
    expect(retryable(session, mine.id)).toBeUndefined();
    expect(retryable(session, reply?.id ?? '')).toBe('bard');
    await expect(retryMessage(session, mine.id)).rejects.toThrow(/Only a message/);
  });

  it('re-rolls a hidden opening when retrying the first visible AI answer', async () => {
    const session = setup(true);
    await session.join(premise);
    await session.join(bard);
    await session.runTurn('bard');
    expect(lines(session)).toEqual(['roll 1', 'roll 1 -> take 1']);
    expect(lines(session, 'user')).toEqual(['roll 1 -> take 1']);
    const firstVisible = session.transcript('user')[0];
    await retryMessage(session, firstVisible?.id ?? '');
    expect(lines(session)).toEqual(['roll 2', 'roll 2 -> take 2']);
    expect(lines(session, 'user')).toEqual(['roll 2 -> take 2']);
  });

  it('retries a visible opening directly without making it askable', async () => {
    const session = setup(false);
    await session.join(premise);
    await session.join(bard);
    await session.runTurn('bard');
    expect(session.askable()).toEqual([]);
    const opening = session.transcript('user')[0];
    expect(retryable(session, opening?.id ?? '')).toBe('premise');
    await retryMessage(session, opening?.id ?? '');
    expect(lines(session)).toEqual(['roll 2']);
  });

  it('keeps a visible opening intact when retrying the AI reply after it', async () => {
    const session = setup(false);
    await session.join(premise);
    await session.join(bard);
    await session.runTurn('bard');
    const reply = session.transcript()[1];
    await retryMessage(session, reply?.id ?? '');
    expect(lines(session)).toEqual(['roll 1', 'roll 1 -> take 2']);
  });

  it('keeps a hidden opening and human message intact when retrying an AI reply after the human', async () => {
    const session = setup(true);
    await session.join(premise);
    await session.join(bard);
    await session.post('user', textContent('hi'));
    await session.runTurn('bard');
    const reply = session.transcript('user')[1];
    await retryMessage(session, reply?.id ?? '');
    expect(lines(session)).toEqual(['roll 1', 'hi', 'roll 1 -> take 2']);
    expect(lines(session, 'user')).toEqual(['hi', 'roll 1 -> take 2']);
  });
});
