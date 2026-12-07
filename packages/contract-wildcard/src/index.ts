import type { Content } from '@virtuocity/core';
import { action, check, contentSchema, defineContract, z } from '@virtuocity/core';

/**
 * Output kind for a wildcard roll: all brainstormed options together with the
 * zero-based index of the option picked at random. Its data is a `WildcardRoll`.
 */
export const WILDCARD_OPTIONS_KIND = 'wildcard-options';

/** One brainstormed candidate direction and its full contribution. */
export const wildcardOptionSchema = z.object({
  angle: z.string().min(1).describe('Short label for the distinct direction this option takes'),
  reply: z.string().min(1).describe('The full contribution for this option'),
});

export type WildcardOption = z.output<typeof wildcardOptionSchema>;

/** One wildcard roll: the generated options and which one was chosen at random. */
export const wildcardRollSchema = z.object({
  options: z.array(wildcardOptionSchema).min(1).describe('All generated options'),
  chosen: z.number().int().min(0).describe('Zero-based index of the chosen option'),
});

export type WildcardRoll = z.output<typeof wildcardRollSchema>;

/** Plain-text form of a wildcard roll, for exports, prompts and fallback views. */
function formatRollText(roll: WildcardRoll): string {
  const header = `Picked #${roll.chosen + 1} of ${roll.options.length}`;
  const lines = roll.options.map((opt, index) => {
    const mark = index === roll.chosen ? ' [Picked]' : '';
    return `${index + 1}.${mark} ${opt.angle}: ${opt.reply}`;
  });
  return [header, ...lines].join('\n');
}

/** A wildcard roll as content, carrying both structured data and a plain-text fallback. */
export function wildcardOptionsContent(roll: WildcardRoll): Content<WildcardRoll> {
  return {
    kind: WILDCARD_OPTIONS_KIND,
    data: roll,
    text: formatRollText(roll),
  };
}

/**
 * Brainstorms several distinct possible contributions for the session and
 * picks one at random, breaking predictability while keeping every option
 * inspectable.
 */
export const wildcardContract = defineContract({
  name: 'wildcard',
  version: '1.0',
  description: 'Generates several distinct contributions and picks one at random.',
  outputs: [WILDCARD_OPTIONS_KIND],
  actions: {
    roll: action({
      description: 'Generate several distinct options for what comes next and pick one at random.',
      input: z.object({}),
      output: z.object({
        options: z.array(wildcardOptionSchema).min(1).describe('The generated options'),
        chosen: z.number().int().min(0).describe('Zero-based index of the chosen option'),
        parts: z
          .array(contentSchema)
          .min(1)
          .describe('The chosen contribution, as content of any kind, each with a plain-text form'),
      }),
    }),
  },
  conformance: [
    {
      name: 'generates options and picks one in range',
      run: async (t) => {
        const { options, chosen, parts } = await t.invoke('roll', {});
        check(options.length > 0, 'expected at least one option');
        check(chosen >= 0 && chosen < options.length, 'expected chosen index to be within options');
        check(parts.length > 0, 'expected at least one content part');
        check(
          parts.every((p) => p.kind.trim() !== ''),
          'expected every part to say what kind it is',
        );
      },
    },
  ],
});
