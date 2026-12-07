import { premiseContract } from '@virtuocity/contract-premise';
import type { CallStats, Content, Skill, SkillContext, VirtuocityModule } from '@virtuocity/core';
import { firstStep, implement, readSettings, textContent } from '@virtuocity/core';
import { deliverPremise } from './deliver';
import { evaluateTemplate, parseTemplate } from './placeholders';
import { fixedPremiseSettings } from './settings';

export * from './placeholders';
export * from './settings';

interface ResolvedPremise {
  readonly messages: Content[];
  readonly stats: readonly CallStats[];
}

/** Validates any placeholders in the actor's premise template; empty when fine. */
function premiseProblems(stored: unknown): readonly string[] {
  const { premise } = readSettings(fixedPremiseSettings, stored);
  const parsed = parseTemplate(premise);
  return parsed.ok ? [] : parsed.errors;
}

async function resolveFixedPremise(
  ctx: SkillContext,
  random: () => number,
): Promise<ResolvedPremise> {
  const { premise } = readSettings(fixedPremiseSettings, ctx.settings);
  if (!premise.trim()) throw new Error("Write the premise in this actor's settings first.");
  const stats: CallStats[] = [];
  const text = await evaluateTemplate(premise, {
    complete: ctx.complete,
    random,
    recordStats: (s) => stats.push(s),
  });
  if (!text.trim()) throw new Error("Write the premise in this actor's settings first.");
  return { messages: [textContent(text.trim())], stats };
}

/** What a removed "Premise (from a prompt)" actor had asked for becomes its premise text. */
const fromPrompt = (old: unknown): unknown => {
  const prompt = (old as { prompt?: unknown } | null)?.prompt;
  return typeof prompt === 'string' ? { premise: prompt } : undefined;
};

/**
 * Creates the Premise skill with an injectable randomness source (for tests and
 * deterministic replays). Opens every session right before its first step,
 * evaluating any `{{SELECT_ONE_FROM ...}}` or `{{SELECT_ONE_FROM_REQUEST ...}}`
 * placeholders afresh each time.
 */
export function createFixedPremiseSkill(random: () => number = Math.random): Skill {
  return {
    id: 'fixed-premise',
    name: 'Premise',
    backing: 'hybrid',
    modalities: ['text'],
    settings: fixedPremiseSettings,
    checkSettings: premiseProblems,
    replaces: [{ skillId: 'prompted-premise', settings: fromPrompt }],
    implements: [
      implement(premiseContract, {
        premise: async (_input, ctx) => ({
          messages: (await resolveFixedPremise(ctx, random)).messages,
        }),
      }),
    ],
    listensTo: [firstStep.type],
    onEvent: async (_event, ctx) => {
      const { messages, stats } = await resolveFixedPremise(ctx, random);
      await deliverPremise(
        ctx,
        messages,
        !readSettings(fixedPremiseSettings, ctx.settings).shown,
        stats,
      );
    },
  };
}

/**
 * Opens every session with the premise written by you (supporting dynamic
 * placeholders). It replaced "Premise (from a prompt)".
 */
export const fixedPremiseSkill = createFixedPremiseSkill();

export const premiseModule: VirtuocityModule = {
  id: 'skill-premise',
  register: (host) => {
    host.contracts.register(premiseContract);
    host.skills.register(fixedPremiseSkill);
  },
};
