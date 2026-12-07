import type { WildcardRoll } from '@virtuocity/contract-wildcard';
import { wildcardRollSchema } from '@virtuocity/contract-wildcard';
import type { StateView } from '@virtuocity/core';
import { defineDocType, z } from '@virtuocity/core';

/** One actor's history of wildcard rolls and which roll is currently viewed in its space. */
export interface WildcardActorLog {
  readonly rolls: readonly WildcardRoll[];
  /** Zero-based index into `rolls`; omitted means the latest roll. */
  readonly selected?: number;
}

export interface WildcardLogState {
  /** Per-actor wildcard roll histories, keyed by actor id. */
  readonly byActor: Readonly<Record<string, WildcardActorLog>>;
}

export type WildcardLogOp =
  | { readonly type: 'record'; readonly roll: WildcardRoll }
  | { readonly type: 'browse'; readonly to: number }
  | { readonly type: 'clear' };

const opSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('record'), roll: wildcardRollSchema }),
  z.object({ type: z.literal('browse'), to: z.number().int().min(0) }),
  z.object({ type: z.literal('clear') }),
]);

/** Clamps an index into `[0, length - 1]`. */
const clampIndex = (index: number, length: number): number =>
  Math.max(0, Math.min(index, length - 1));

function applyActorOp(entry: WildcardActorLog, op: WildcardLogOp): WildcardActorLog {
  switch (op.type) {
    case 'record':
      return { rolls: [...entry.rolls, op.roll] };
    case 'browse':
      if (entry.rolls.length === 0) return entry;
      return { rolls: entry.rolls, selected: clampIndex(op.to, entry.rolls.length) };
    case 'clear':
      return { rolls: [] };
  }
}

/**
 * Per-actor log of wildcard rolls. Stored in the operation log so rewinding,
 * branching and saving move roll histories together with the session.
 */
export const wildcardLogDoc = defineDocType<WildcardLogState, WildcardLogOp>({
  id: 'wildcard-log',
  version: 1,
  description: 'History of wildcard rolls per actor and which roll is shown in its space.',
  op: opSchema,
  initial: () => ({ byActor: {} }),
  apply: (state, op, meta) => {
    const existing = state.byActor[meta.actorId] ?? { rolls: [] };
    return {
      byActor: {
        ...state.byActor,
        [meta.actorId]: applyActorOp(existing, op),
      },
    };
  },
});

/** The document id of a session's wildcard roll log. */
export const WILDCARD_LOG = 'wildcard-log';

/** One actor's rolls and the resolved current index (-1 when there are no rolls). */
export function wildcardLogOf(
  state: Pick<StateView, 'read'>,
  actorId: string,
): { readonly rolls: readonly WildcardRoll[]; readonly current: number } {
  const entry = state.read(WILDCARD_LOG, wildcardLogDoc).byActor[actorId];
  const rolls = entry?.rolls ?? [];
  if (rolls.length === 0) return { rolls, current: -1 };
  const current =
    entry?.selected === undefined ? rolls.length - 1 : clampIndex(entry.selected, rolls.length);
  return { rolls, current };
}
