import { spaceContract } from '@virtuocity/contract-space';
import { speakerContract } from '@virtuocity/contract-speaker';
import type { WildcardOption, WildcardRoll } from '@virtuocity/contract-wildcard';
import {
  wildcardContract,
  wildcardOptionSchema,
  wildcardOptionsContent,
} from '@virtuocity/contract-wildcard';
import type {
  CallStats,
  Content,
  Skill,
  SkillContext,
  Starter,
  VirtuocityModule,
} from '@virtuocity/core';
import { completeStructured, implement, readSettings, textContent, z } from '@virtuocity/core';
import { WILDCARD_LOG, wildcardLogDoc, wildcardLogOf } from './log';
import { buildWildcardPrompt, wildcardContextBudget, wildcardSettings } from './prompt';

export * from './log';
export * from './prompt';

const wildcardResponseSchema = z.object({
  options: z.array(wildcardOptionSchema).min(1),
});

interface RollOutcome {
  readonly options: WildcardOption[];
  readonly chosen: number;
  readonly parts: Content[];
  readonly stats: readonly CallStats[];
}

/** Uniformly selects an index in `[0, count - 1]` using the injected RNG. */
function pickUniform(count: number, random: () => number): number {
  return Math.min(count - 1, Math.max(0, Math.floor(random() * count)));
}

/** Normalizes structured options by trimming whitespace while preserving non-empty entries. */
function cleanOptions(raw: readonly WildcardOption[]): WildcardOption[] {
  return raw
    .map((o) => ({ angle: o.angle.trim(), reply: o.reply.trim() }))
    .filter((o) => o.angle !== '' && o.reply !== '');
}

/** Generates distinct options, picks one uniformly, logs the roll, and returns the chosen part. */
async function generateRoll(ctx: SkillContext, random: () => number): Promise<RollOutcome> {
  const settings = readSettings(wildcardSettings, ctx.settings);
  const { text: context } = ctx.context(wildcardContextBudget(settings));
  const messages = buildWildcardPrompt(ctx.actor, ctx.everyone, ctx.transcript, {
    settings,
    context,
    cast: ctx.cast,
  });
  const { value, calls } = await completeStructured(
    ctx.complete,
    { modality: 'text', messages },
    wildcardResponseSchema,
    { name: 'wildcard_options' },
  );
  const options = cleanOptions(value.options);
  if (options.length === 0) throw new Error('The model returned no valid wildcard options.');
  const chosen = pickUniform(options.length, random);
  const picked = options[chosen];
  if (!picked) throw new Error('Failed to select a wildcard option.');
  const roll: WildcardRoll = { options, chosen };
  await ctx.state.change(WILDCARD_LOG, wildcardLogDoc, { type: 'record', roll });
  return {
    options,
    chosen,
    parts: [textContent(picked.reply)],
    stats: calls.map((c) => c.stats),
  };
}

/** Runs a roll and posts only the chosen reply into the session transcript. */
async function takeWildcardTurn(ctx: SkillContext, random: () => number): Promise<void> {
  const { parts, stats } = await generateRoll(ctx, random);
  const [reply] = parts;
  if (reply) await ctx.post(reply, stats);
}

/** Renders the actor's currently selected wildcard roll in its space. */
function fillSpace(ctx: SkillContext) {
  const { rolls, current } = wildcardLogOf(ctx.state, ctx.actor.id);
  const roll = rolls[current];
  if (!roll) return { parts: [] };
  const parts = [wildcardOptionsContent(roll)];
  if (rolls.length < 2) return { parts };
  return { parts, items: rolls.map(wildcardOptionsContent), current };
}

async function browseSpace(ctx: SkillContext, to: number) {
  await ctx.state.change(WILDCARD_LOG, wildcardLogDoc, { type: 'browse', to });
  return fillSpace(ctx);
}

async function discardSpace(ctx: SkillContext) {
  await ctx.state.change(WILDCARD_LOG, wildcardLogDoc, { type: 'clear' });
  return fillSpace(ctx);
}

/**
 * Creates the Wildcard skill with an injectable RNG for deterministic testing.
 * Generates several genuinely distinct options in one structured model call,
 * picks one uniformly at random, posts only the chosen reply, and logs every
 * option in the actor's space so people can inspect or browse past rolls.
 */
export function createWildcardSkill(random: () => number = Math.random): Skill {
  return {
    id: 'wildcard',
    name: 'Wildcard',
    backing: 'llm',
    modalities: ['text'],
    persona: true,
    character: true,
    settings: wildcardSettings,
    waitsToBeAsked: (stored) => !readSettings(wildcardSettings, stored).automatic,
    implements: [
      implement(wildcardContract, {
        roll: (_input, ctx) => generateRoll(ctx, random),
      }),
      implement(speakerContract, {
        speak: async (_input, ctx) => ({ parts: (await generateRoll(ctx, random)).parts }),
      }),
      implement(spaceContract, {
        fill: (_input, ctx) => Promise.resolve(fillSpace(ctx)),
        browse: ({ to }, ctx) => browseSpace(ctx, to),
        discard: (_input, ctx) => discardSpace(ctx),
      }),
    ],
    takeTurn: (ctx) => takeWildcardTurn(ctx, random),
    onRequest: (ctx) => takeWildcardTurn(ctx, random),
  };
}

/** Default Wildcard skill using `Math.random`. */
export const wildcardSkill: Skill = createWildcardSkill();

/** Ready-made Wildcard actor offered in the Library on a fresh start. */
export const wildcardStarter: Starter = {
  id: 'wildcard',
  personality: {
    name: 'Wildcard',
    description:
      'Brainstorms several genuinely different directions for what comes next and picks one at random, showing all options in its space.',
  },
  needs: [wildcardContract],
};

export const wildcardModule: VirtuocityModule = {
  id: 'skill-wildcard',
  register: (host) => {
    host.contracts.register(wildcardContract);
    host.contracts.register(speakerContract);
    host.contracts.register(spaceContract);
    host.docTypes.register(wildcardLogDoc);
    host.skills.register(wildcardSkill);
    host.starters.register(wildcardStarter);
  },
};
