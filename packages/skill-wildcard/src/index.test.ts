import { describe, expect, it } from 'vitest';
import { spaceContract } from '@virtuocity/contract-space';
import { speakerContract } from '@virtuocity/contract-speaker';
import { WILDCARD_OPTIONS_KIND, wildcardContract } from '@virtuocity/contract-wildcard';
import type { Actor, CompletionRequest } from '@virtuocity/core';
import {
  ModuleHost,
  SessionRuntime,
  castStarter,
  conformanceSuite,
  conformanceTarget,
  coreModule,
  loadModules,
  scriptedProvider,
  seededRandom,
  textContent,
} from '@virtuocity/core';
import {
  WILDCARD_LOG,
  createWildcardSkill,
  wildcardLogDoc,
  wildcardModule,
  wildcardSkill,
  wildcardStarter,
} from './index';

const sampleRoll = (tag: string) =>
  JSON.stringify({
    options: [
      { angle: `${tag} calm`, reply: `${tag} reply A.` },
      { angle: `${tag} twist`, reply: `${tag} reply B.` },
      { angle: `${tag} bold`, reply: `${tag} reply C.` },
    ],
  });

function wildcardActor(settings?: Readonly<Record<string, unknown>>): Actor {
  return {
    id: 'wild',
    controller: 'ai',
    personality: { name: 'Wildcard', description: 'Unpredictable voice.' },
    skillIds: ['wildcard'],
    ...(settings ? { settings: { wildcard: settings } } : {}),
  };
}

function setupSession(
  replies: readonly string[],
  random: () => number = seededRandom(42),
  seenRequests: CompletionRequest[] = [],
) {
  let index = 0;
  const host = loadModules(new ModuleHost(), [coreModule]);
  host.contracts.register(wildcardContract);
  host.contracts.register(speakerContract);
  host.contracts.register(spaceContract);
  host.docTypes.register(wildcardLogDoc);
  host.skills.register(createWildcardSkill(random));
  host.providers.register(
    scriptedProvider((request) => {
      seenRequests.push(request);
      const reply = replies[index] ?? replies[replies.length - 1] ?? sampleRoll('default');
      index++;
      return reply;
    }),
  );
  return new SessionRuntime({
    host,
    modelDefaults: () => ({ text: 'scripted:model' }),
  });
}

describe('wildcard skill', () => {
  it('generates options, picks deterministically, posts only the chosen reply, and logs the roll', async () => {
    const rng = seededRandom(7);
    const expectedIndex = Math.floor(seededRandom(7)() * 3);
    const seen: CompletionRequest[] = [];
    const session = setupSession(['not valid json', sampleRoll('First')], rng, seen);
    await session.join(wildcardActor({ options: 3, length: 'short' }));
    await session.post('user', textContent('The door clicks shut.'));

    await session.runTurn('wild');

    // First attempt failed JSON validation and triggered one repair; stats aggregate both calls.
    expect(seen).toHaveLength(2);
    const [firstCall] = seen;
    expect(firstCall).toMatchObject({
      responseSchema: { name: 'wildcard_options' },
      messages: [
        { role: 'system', content: expect.stringContaining('3 genuinely distinct') },
        { role: 'user', content: expect.stringContaining('The door clicks shut.') },
      ],
    });

    const expectedReplies = ['First reply A.', 'First reply B.', 'First reply C.'];
    const expectedReply = expectedReplies[expectedIndex] ?? '';
    const posted = session.transcript().at(-1);
    expect(posted).toMatchObject(textContent(expectedReply));
    expect(posted?.stats).toHaveLength(2);

    const log = session.workspace.read(WILDCARD_LOG, wildcardLogDoc).byActor['wild'];
    expect(log).toMatchObject({
      rolls: [
        {
          chosen: expectedIndex,
          options: [{ angle: 'First calm' }, { angle: 'First twist' }, { angle: 'First bold' }],
        },
      ],
    });
  });

  it('fills, browses, and discards rolls in its space', async () => {
    const session = setupSession([sampleRoll('One'), sampleRoll('Two')], () => 0.4);
    await session.join(wildcardActor());

    // Empty space before any rolls.
    const empty = await session.invoke('wild', spaceContract, 'fill', {});
    expect(empty.parts).toEqual([]);
    expect(empty.items).toBeUndefined();

    // First roll: shows content, no stepper items until 2+ rolls exist.
    await session.runTurn('wild');
    const afterOne = await session.invoke('wild', spaceContract, 'fill', {});
    expect(afterOne.parts).toHaveLength(1);
    expect(afterOne.parts[0]?.kind).toBe(WILDCARD_OPTIONS_KIND);
    expect(afterOne.items).toBeUndefined();

    // Second roll: shows latest roll and populates items + current for SpaceBrowse.
    await session.runTurn('wild');
    const afterTwo = await session.invoke('wild', spaceContract, 'fill', {});
    expect(afterTwo.items).toHaveLength(2);
    expect(afterTwo.current).toBe(1);
    expect((afterTwo.parts[0]?.data as { options: { angle: string }[] }).options[0]?.angle).toBe(
      'Two calm',
    );

    // Browse back to the first roll.
    await session.invoke('wild', spaceContract, 'browse', { to: 0 });
    const browsed = await session.invoke('wild', spaceContract, 'fill', {});
    expect(browsed.current).toBe(0);
    expect((browsed.parts[0]?.data as { options: { angle: string }[] }).options[0]?.angle).toBe(
      'One calm',
    );

    // A new roll resets selection to the newest roll.
    await session.runTurn('wild');
    const afterThree = await session.invoke('wild', spaceContract, 'fill', {});
    expect(afterThree.items).toHaveLength(3);
    expect(afterThree.current).toBe(2);

    // Discard clears the log.
    const cleared = await session.invoke('wild', spaceContract, 'discard', {});
    expect(cleared.parts).toEqual([]);
    expect((await session.invoke('wild', spaceContract, 'fill', {})).parts).toEqual([]);
  });

  it('toggles waitsToBeAsked via the automatic setting (off by default)', () => {
    const waits = (stored: unknown) => wildcardSkill.waitsToBeAsked?.(stored);
    expect(waits(undefined)).toBe(true);
    expect(waits({ automatic: false })).toBe(true);
    expect(waits({ automatic: true })).toBe(false);
  });

  it('reverts logged rolls when the session rewinds', async () => {
    const session = setupSession([sampleRoll('One'), sampleRoll('Two')], () => 0.1);
    await session.join(wildcardActor());
    const intro = await session.post('user', textContent('Start.'));

    await session.runTurn('wild');
    const firstTurnMessage = session.transcript().at(-1);
    await session.runTurn('wild');

    expect(
      session.workspace.read(WILDCARD_LOG, wildcardLogDoc).byActor['wild']?.rolls,
    ).toHaveLength(2);

    expect(firstTurnMessage).toBeDefined();
    if (!firstTurnMessage) return;
    await session.rewindToMessage(firstTurnMessage.id);
    expect(
      session.workspace.read(WILDCARD_LOG, wildcardLogDoc).byActor['wild']?.rolls,
    ).toHaveLength(1);

    await session.rewindToMessage(intro.id);
    expect(
      session.workspace.read(WILDCARD_LOG, wildcardLogDoc).byActor['wild']?.rolls ?? [],
    ).toHaveLength(0);
  });

  it('registers a Wildcard starter actor that resolves to the wildcard skill', () => {
    const host = loadModules(new ModuleHost(), [coreModule, wildcardModule]);
    const starter = host.starters.find(wildcardStarter.id);
    expect(starter?.personality.name).toBe('Wildcard');
    const actor = starter && castStarter(starter, host.skills.list());
    expect(actor?.personality.name).toBe('Wildcard');
    expect(actor?.skillIds).toEqual(['wildcard']);
  });
});

describe('wildcard conformance', () => {
  const skill = createWildcardSkill(seededRandom(99));
  const provider = scriptedProvider(() => sampleRoll('Conf'));

  describe('conforms to wildcard@1.0', () => {
    const target = conformanceTarget(wildcardContract, {
      skills: [skill],
      provider,
      modelDefaults: { text: 'text-model' },
    });
    for (const testCase of conformanceSuite(wildcardContract)) {
      it(`${testCase.contractId}: ${testCase.name}`, () => testCase.run(target));
    }
  });

  describe('conforms to speaker@1.0', () => {
    const target = conformanceTarget(speakerContract, {
      skills: [skill],
      provider,
      modelDefaults: { text: 'text-model' },
    });
    for (const testCase of conformanceSuite(speakerContract)) {
      it(`${testCase.contractId}: ${testCase.name}`, () => testCase.run(target));
    }
  });

  describe('conforms to space@1.2', () => {
    const target = conformanceTarget(spaceContract, {
      skills: [skill],
      provider,
      modelDefaults: { text: 'text-model' },
    });
    for (const testCase of conformanceSuite(spaceContract)) {
      it(`${testCase.contractId}: ${testCase.name}`, () => testCase.run(target));
    }
  });
});
