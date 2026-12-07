import type { Actor, CompletionRequest, ModelProvider, Skill } from '@virtuocity/core';
import {
  ModuleHost,
  SessionRuntime,
  coreModule,
  implement,
  instructionsContract,
  loadModules,
  scriptedProvider,
  seededRandom,
  startSession,
  textContent,
} from '@virtuocity/core';
import { describe, expect, it } from 'vitest';
import {
  createFixedPremiseSkill,
  evaluateTemplate,
  fixedPremiseSkill,
  parseTemplate,
} from './index';

const actor = (id: string, skillIds: string[], settings?: Record<string, unknown>): Actor => ({
  id,
  controller: 'ai',
  personality: { name: id, description: `${id} is here.` },
  skillIds,
  ...(settings ? { settings } : {}),
});

const you: Actor = { ...actor('you', []), controller: 'human' };

const rulesSkill: Skill = {
  id: 'rules',
  name: 'Rules',
  backing: 'code',
  implements: [
    implement(instructionsContract, {
      instructions: () => Promise.resolve({ text: 'ALWAYS SPEAK LIKE A PIRATE.' }),
    }),
  ],
};

function setup(provider: ModelProvider, random: () => number = seededRandom(42)) {
  const host = loadModules(new ModuleHost(), [coreModule]);
  host.skills.register(createFixedPremiseSkill(random));
  host.skills.register(rulesSkill);
  host.providers.register(provider);
  return new SessionRuntime({
    host,
    modelDefaults: () => ({ text: `${provider.id}:text-model` }),
  });
}

describe('parseTemplate', () => {
  it('parses plain text, multiple placeholders, whitespace, escapes, and multi-line strings', () => {
    const source = [
      'Literal \\{{NOT_A_CMD}} and path C:\\temp.',
      'In {{  SELECT_ONE_FROM  "rainy inn, snowy \\"cabin\\"\\nfloor 2" , ","  }}',
      'you meet {{ SELECT_ONE_FROM_REQUEST "Name 3\\tstrangers\nwith secrets", "|" }}.',
    ].join('\n');
    const parsed = parseTemplate(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.segments).toEqual([
      { kind: 'text', text: 'Literal {{NOT_A_CMD}} and path C:\\temp.\nIn ' },
      {
        kind: 'command',
        name: 'SELECT_ONE_FROM',
        args: ['rainy inn, snowy "cabin"\nfloor 2', ','],
        line: 2,
      },
      { kind: 'text', text: '\nyou meet ' },
      {
        kind: 'command',
        name: 'SELECT_ONE_FROM_REQUEST',
        args: ['Name 3\tstrangers\nwith secrets', '|'],
        line: 3,
      },
      { kind: 'text', text: '.' },
    ]);
  });

  it('supports custom commands via the extensible registry', async () => {
    const custom = {
      UPPER: {
        validate: (args: readonly string[], line: number) =>
          args.length === 1 ? [] : [`Line ${line}: UPPER expects 1 argument.`],
        evaluate: (args: readonly string[]) => Promise.resolve((args[0] ?? '').toUpperCase()),
      },
    };
    const result = await evaluateTemplate(
      'Hello {{UPPER "world"}}!',
      {
        complete: () => Promise.reject(new Error('not called')),
        random: () => 0,
        recordStats: () => {},
      },
      custom,
    );
    expect(result).toBe('Hello WORLD!');
  });

  it('reports syntax errors without silent fallbacks', () => {
    expect(parseTemplate('Hello {{')).toEqual({
      ok: false,
      errors: [expect.stringContaining('expected a placeholder command name')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM')).toEqual({
      ok: false,
      errors: [expect.stringContaining('unclosed placeholder')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM "a, b", ","')).toEqual({
      ok: false,
      errors: [expect.stringContaining('unclosed placeholder')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM "unclosed}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('unclosed double-quoted string')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM rain, snow}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('double-quoted argument')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM "a, b", ",", }}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('double-quoted argument')],
    });
    expect(parseTemplate('Hello {{SELECT_ONE_FROM "a, b" ","}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('expected "," or "}}"')],
    });
  });

  it('reports command validation errors with line numbers', () => {
    expect(parseTemplate('{{UNKNOWN "a"}}')).toEqual({
      ok: false,
      errors: ['Line 1: unknown placeholder command "UNKNOWN".'],
    });
    expect(parseTemplate('{{toString}}')).toEqual({
      ok: false,
      errors: ['Line 1: unknown placeholder command "toString".'],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM "a, b"}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('expects 2 arguments')],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM "a, b", ""}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('separator must not be empty')],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM "only one", ","}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('at least 2 non-empty options')],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM " , , ", ","}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('at least 2 non-empty options')],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM_REQUEST "  ", "|"}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('prompt must not be empty')],
    });
    expect(parseTemplate('{{SELECT_ONE_FROM_REQUEST "Give 3 moods", ""}}')).toEqual({
      ok: false,
      errors: [expect.stringContaining('separator must not be empty')],
    });
  });
});

describe('fixedPremiseSkill with placeholders', () => {
  it('uses hybrid backing with text modality and validates templates in checkSettings', () => {
    expect(fixedPremiseSkill.backing).toBe('hybrid');
    expect(fixedPremiseSkill.modalities).toEqual(['text']);
    expect(fixedPremiseSkill.checkSettings?.(undefined)).toEqual([]);
    expect(fixedPremiseSkill.checkSettings?.({ premise: '   ' })).toEqual([]);
    expect(
      fixedPremiseSkill.checkSettings?.({ premise: '{{SELECT_ONE_FROM "a, b", ","}}' }),
    ).toEqual([]);
    expect(
      fixedPremiseSkill.checkSettings?.({ premise: '{{SELECT_ONE_FROM "solo", ","}}' }),
    ).toEqual([expect.stringContaining('at least 2 non-empty options')]);
  });

  it('deterministically picks options for SELECT_ONE_FROM with no model calls', async () => {
    const provider = scriptedProvider(() => 'unused');
    const picks = [0.0, 0.99];
    const runtime = setup(provider, () => picks.shift() ?? 0);
    await startSession(runtime, [
      you,
      actor('premise', ['fixed-premise'], {
        'fixed-premise': {
          premise:
            'Weather: {{SELECT_ONE_FROM "rain, fog, snow", ","}}. Place: {{SELECT_ONE_FROM "inn\\nlighthouse", "\\n"}}.',
          shown: true,
        },
      }),
    ]);
    await runtime.post('you', textContent('Begin.'));
    expect(runtime.transcript()[0]?.text).toBe('Weather: rain. Place: lighthouse.');
    expect(runtime.transcript()[0]?.stats).toBeUndefined();
    expect(runtime.calls.list()).toHaveLength(0);
  });

  it('runs SELECT_ONE_FROM_REQUEST as a pure request without standing instructions and records stats', async () => {
    const seen: CompletionRequest[] = [];
    const provider = scriptedProvider((req) => {
      seen.push(req);
      return seen.length === 1
        ? 'a sunken cathedral | a clockwork lighthouse | a glass train'
        : 'a brass key; a torn map; a silver compass';
    });
    const picks = [0.4, 0.9];
    const runtime = setup(provider, () => picks.shift() ?? 0);
    await startSession(runtime, [
      you,
      actor('rules', ['rules']),
      actor('premise', ['fixed-premise'], {
        'fixed-premise': {
          premise:
            'You arrive at {{SELECT_ONE_FROM_REQUEST "Give 3 settings", "|"}} carrying {{SELECT_ONE_FROM_REQUEST "Give 3 items", ";"}}.',
          shown: true,
        },
      }),
    ]);
    await runtime.post('you', textContent('I step inside.'));
    expect(runtime.transcript()[0]?.text).toBe(
      'You arrive at a clockwork lighthouse carrying a silver compass.',
    );
    expect(runtime.transcript()[0]?.stats).toHaveLength(2);
    expect(seen).toHaveLength(2);
    for (const req of seen) {
      expect('withoutInstructions' in req).toBe(false);
      const system = req.messages.find((m) => m.role === 'system');
      expect(system?.content).not.toContain('PIRATE');
    }
    expect(seen[0]?.messages.find((m) => m.role === 'user')?.content).toBe('Give 3 settings');
    expect(seen[1]?.messages.find((m) => m.role === 'user')?.content).toBe('Give 3 items');
  });

  it('fails strictly when SELECT_ONE_FROM_REQUEST receives blank, unsplit, or single-option replies', async () => {
    for (const [reply, expected] of [
      ['   ', /empty reply/],
      ['A single unseparated sentence.', /did not contain the separator/],
      ['Only one option |   ', /at least 2 non-empty options/],
    ] as const) {
      const runtime = setup(scriptedProvider(() => reply));
      await startSession(runtime, [
        you,
        actor('premise', ['fixed-premise'], {
          'fixed-premise': {
            premise: 'Setting: {{SELECT_ONE_FROM_REQUEST "Give 3 settings", "|"}}',
            shown: true,
          },
        }),
      ]);
      await expect(runtime.post('you', textContent('Go.'))).rejects.toThrow(expected);
      expect(runtime.transcript()).toHaveLength(0);
    }
  });
});
