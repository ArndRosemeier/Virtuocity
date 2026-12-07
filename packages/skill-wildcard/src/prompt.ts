import type { Actor, ChatMessage, Message } from '@virtuocity/core';
import { defineSettings, estimateTokens, fitNewest, sessionText, z } from '@virtuocity/core';

export const wildcardSettings = defineSettings({
  options: z
    .number()
    .int()
    .min(2)
    .max(20)
    .default(5)
    .describe('How many genuinely distinct options to generate before picking one at random'),
  length: z
    .enum(['short', 'medium', 'long'])
    .default('medium')
    .describe('Target length for each brainstormed option'),
  memory: z
    .number()
    .int()
    .min(1000)
    .optional()
    .describe(
      'Maximum tokens of session history and background to read per roll. Leave blank for all',
    ),
  automatic: z
    .boolean()
    .default(false)
    .describe(
      'Allow a director to pick this actor automatically. When off, it acts only when you ask',
    ),
});

export type WildcardSettings = z.output<typeof wildcardSettings>;

/** Share of a limited memory budget reserved for assembled background context. */
const BACKGROUND_SHARE = 0.25;

/** Token budget for assembled background context; unlimited when memory is unset. */
export const wildcardContextBudget = (settings: WildcardSettings): number =>
  settings.memory === undefined ? Infinity : Math.floor(settings.memory * BACKGROUND_SHARE);

const LENGTH_GUIDANCE: Readonly<Record<WildcardSettings['length'], string>> = {
  short: 'Write each reply in one to three concise sentences.',
  medium: 'Write each reply as roughly one paragraph.',
  long: 'Write each reply as a few rich paragraphs.',
};

const HIDDEN_NOTE =
  'Some messages you can see are hidden from other participants. You may draw on them without exposing them directly.';

export interface WildcardPromptOptions {
  readonly settings?: WildcardSettings;
  /** Assembled background context from `ctx.context(...)`. */
  readonly context?: string;
  /** Current session cast; defaults to `actors`. */
  readonly cast?: readonly Actor[];
}

function buildSystemInstruction(
  actor: Actor,
  others: readonly Actor[],
  settings: WildcardSettings,
  extra: { readonly context: string; readonly hasHidden: boolean },
): string {
  const peers = others.map((a) => a.personality.name).join(', ');
  const parts = [
    `You are ${actor.personality.name}, participating in a collaborative session.`,
    actor.personality.description.trim(),
    peers ? `Other participants in the cast: ${peers}.` : '',
    `Brainstorm exactly ${settings.options} genuinely distinct candidate contributions for what comes next in the session.`,
    'Make the options meaningfully different in direction, tone, twist, or approach—never simple paraphrases of the same idea.',
    'For every option, provide a short "angle" label summarizing its distinct direction and a full "reply" written directly as your contribution, without prefixing your own name or speaking for other participants.',
    LENGTH_GUIDANCE[settings.length],
    extra.hasHidden ? HIDDEN_NOTE : '',
    extra.context ? `Background context:\n\n${extra.context}` : '',
  ];
  return parts.filter(Boolean).join('\n\n');
}

function trimHistory(
  history: readonly Message[],
  actors: readonly Actor[],
  budget: number,
): readonly Message[] {
  const nonEmpty = history.filter((m) => m.text.trim() !== '');
  if (!Number.isFinite(budget)) return nonEmpty;
  return fitNewest(nonEmpty, Math.max(0, budget), (m) => estimateTokens(sessionText([m], actors)));
}

/**
 * Builds a content-neutral prompt asking for `settings.options` distinct
 * candidate contributions given the session history and assembled context.
 */
export function buildWildcardPrompt(
  actor: Actor,
  actors: readonly Actor[],
  history: readonly Message[],
  options: WildcardPromptOptions = {},
): ChatMessage[] {
  const settings = options.settings ?? wildcardSettings.parse({});
  const others = (options.cast ?? actors).filter((a) => a.id !== actor.id);
  const hasHidden = history.some((m) => m.actorId !== actor.id && (m.hiddenFrom?.length ?? 0) > 0);
  const system = buildSystemInstruction(actor, others, settings, {
    context: options.context ?? '',
    hasHidden,
  });
  const historyBudget =
    settings.memory === undefined ? Infinity : settings.memory - estimateTokens(system);
  const kept = trimHistory(history, actors, historyBudget);
  const transcript = sessionText(kept, actors);
  const userContent = transcript
    ? `Session so far:\n\n${transcript}\n\nGenerate ${settings.options} genuinely distinct options for ${actor.personality.name}'s next contribution.`
    : `The session has not started yet. Generate ${settings.options} genuinely distinct opening contributions for ${actor.personality.name}.`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: userContent },
  ];
}
