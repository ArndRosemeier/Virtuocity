import { describe, expect, it } from 'vitest';
import type { Actor } from './actor';
import { coreModule } from './core-module';
import { implement } from './implementation';
import { instructionsContract, withInstructions } from './instructions';
import { ModuleHost, loadModules } from './module';
import type { CompletionRequest } from './provider';
import { SessionRuntime } from './runtime';
import type { Skill } from './skill';
import { scriptedProvider } from './testing';

describe('withInstructions', () => {
  const user = { role: 'user', content: 'Hi' } as const;

  it('combines instructions ahead of the call’s own system prompt', () => {
    const system = { role: 'system', content: 'You are Lyra.' } as const;
    expect(
      withInstructions([system, user], ['Use British spelling.', ' ', 'Mark speech with >']),
    ).toEqual([
      { role: 'system', content: 'Use British spelling.\n\nMark speech with >\n\nYou are Lyra.' },
      user,
    ]);
  });

  it('adds a system prompt when the call has none, and changes nothing without instructions', () => {
    expect(withInstructions([user], ['Be brief.'])).toEqual([
      { role: 'system', content: 'Be brief.' },
      user,
    ]);
    const messages = [user];
    expect(withInstructions(messages, [])).toBe(messages);
  });
});

describe('ModelRequest.withoutInstructions', () => {
  it('skips standing instructions for pure calls while normal calls still receive them', async () => {
    const seen: CompletionRequest[] = [];
    const rules: Skill = {
      id: 'rules',
      name: 'Rules',
      backing: 'code',
      implements: [
        implement(instructionsContract, {
          instructions: () => Promise.resolve({ text: 'Standing rule.' }),
        }),
      ],
    };
    const caller: Skill = {
      id: 'caller',
      name: 'Caller',
      backing: 'llm',
      takeTurn: async (ctx) => {
        await ctx.complete({
          modality: 'text',
          messages: [{ role: 'user', content: 'normal' }],
        });
        await ctx.complete({
          modality: 'text',
          withoutInstructions: true,
          messages: [{ role: 'user', content: 'pure' }],
        });
      },
    };
    const host = loadModules(new ModuleHost(), [coreModule]);
    host.skills.register(rules);
    host.skills.register(caller);
    host.providers.register(
      scriptedProvider((req) => {
        seen.push(req);
        return 'ok';
      }),
    );
    const session = new SessionRuntime({
      host,
      modelDefaults: () => ({ text: 'scripted:model' }),
    });
    const ai = (id: string, skillIds: string[]): Actor => ({
      id,
      controller: 'ai',
      personality: { name: id, description: '' },
      skillIds,
    });
    await session.join(ai('rules', ['rules']));
    await session.join(ai('caller', ['caller']));
    await session.runTurn('caller');

    expect(seen).toHaveLength(2);
    expect(seen[0]?.messages).toEqual([
      { role: 'system', content: 'Standing rule.' },
      { role: 'user', content: 'normal' },
    ]);
    expect(seen[1]?.messages).toEqual([{ role: 'user', content: 'pure' }]);
    expect('withoutInstructions' in (seen[1] ?? {})).toBe(false);
  });
});
