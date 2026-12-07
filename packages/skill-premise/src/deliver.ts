import type { CallStats, ChangeOptions, Content, SkillContext } from '@virtuocity/core';

/**
 * Posts this actor's opening premise messages, recording any model call stats
 * on the first posted message. A hidden premise is posted for AI actors only,
 * never for the people.
 */
export async function deliverPremise(
  ctx: SkillContext,
  messages: readonly Content[],
  hidden: boolean,
  stats?: readonly CallStats[],
): Promise<void> {
  const humans = ctx.actors.filter((a) => a.controller === 'human').map((a) => a.id);
  const options: ChangeOptions = hidden ? { hiddenFrom: humans } : {};
  const recorded = stats && stats.length > 0 ? stats : undefined;
  for (const [index, message] of messages.entries()) {
    await ctx.post(message, index === 0 ? recorded : undefined, options);
  }
}
