import type { Actor } from './actor';
import type { AssetStore } from './assets';
import type { CallLog, CallMeta } from './calls';
import { anySignal } from './calls';
import type { DecisionRequest, DecisionResult } from './decisions';
import { DECISIONS_MODALITY } from './decisions';
import { decisionCall } from './decision-call';
import { instructionsContract, standingInstructions, withInstructions } from './instructions';
import type { ModelOverrides } from './models';
import { parseModelRef, resolveModel, resolveModelSelection } from './models';
import { withPictureUrls } from './pictures';
import type { CompletionRequest, CompletionResult, ModelProvider, ModelRequest } from './provider';
import type { Skill } from './skill';
import { implementersOf } from './skill';
import type { InvokeAction } from './skill-context';
import type { CallStats } from './stats';

export interface CallerDeps {
  readonly calls: CallLog;
  readonly assets: AssetStore;
  readonly providers: (id: string) => ModelProvider;
  readonly modelDefaults: () => ModelOverrides;
  readonly actors: () => readonly Actor[];
  readonly skills: () => readonly Skill[];
  readonly invoke: InvokeAction;
  readonly stopSignal: () => AbortSignal | undefined;
  readonly keepOnStop: () => boolean;
  readonly recordStats: (stats: CallStats) => void;
}

/**
 * Runs model and decision calls for a session: resolves model layers, applies
 * standing instructions (unless opted out), resolves picture URLs, traces calls,
 * and records their stats.
 */
export class SessionCaller {
  constructor(private readonly deps: CallerDeps) {}

  /** Runs one model call for a skill: picks the model, traces the call, records its cost. */
  async complete(actor: Actor, skill: Skill, request: ModelRequest): Promise<CompletionResult> {
    const { withoutInstructions, ...completion } = request;
    const selection = resolveModelSelection(completion.modality, this.#models(actor, skill));
    const keepOnStop =
      completion.responseSchema || !this.deps.keepOnStop() ? undefined : this.deps.stopSignal();
    return this.#call(
      { actorId: actor.id, skillId: skill.id, ...(keepOnStop ? { keepOnStop } : {}) },
      {
        ...completion,
        ...selection,
        messages: await this.#instructed(actor, skill, completion, withoutInstructions),
      },
    );
  }

  /** Runs one decision call for a skill, traced and counted like any model call. */
  async decide(
    actor: Actor,
    skill: Skill,
    request: Omit<DecisionRequest, 'model'>,
  ): Promise<DecisionResult> {
    const model = resolveModel(DECISIONS_MODALITY.id, this.#models(actor, skill));
    const call = decisionCall(model, request, this.deps.providers);
    await this.#call({ actorId: actor.id, skillId: skill.id }, call.traced, call.run);
    return call.result();
  }

  /** Runs a pure model call for the person using default models, with no standing instructions. */
  assist(request: Omit<CompletionRequest, 'model'>, purpose: string): Promise<CompletionResult> {
    const selection = resolveModelSelection(request.modality, {
      defaults: this.deps.modelDefaults(),
    });
    return this.#call({ actorId: 'user', skillId: purpose }, { ...request, ...selection });
  }

  #models(actor: Actor, skill: Skill) {
    return { defaults: this.deps.modelDefaults(), actor: actor.models, skill: skill.models };
  }

  async #call(
    meta: CallMeta,
    request: CompletionRequest,
    run = (r: CompletionRequest) => this.#run(r),
  ): Promise<CompletionResult> {
    const signal = anySignal(request.signal, this.deps.stopSignal());
    const full = { ...request, ...(signal ? { signal } : {}) };
    const result = await this.deps.calls.track(meta, full, run);
    this.deps.recordStats(result.stats);
    return result;
  }

  async #run(request: CompletionRequest): Promise<CompletionResult> {
    const { provider, model } = parseModelRef(request.model);
    const messages = await withPictureUrls(request.messages, this.deps.assets);
    return this.deps.providers(provider).complete({ ...request, messages, model });
  }

  /** Adds standing instructions to text calls unless opted out or the caller provides instructions. */
  async #instructed(
    actor: Actor,
    skill: Skill,
    request: Omit<CompletionRequest, 'model'>,
    withoutInstructions?: boolean,
  ) {
    const source = implementersOf([skill], instructionsContract).length > 0;
    if (withoutInstructions || request.modality !== 'text' || source) return request.messages;
    const ask = (id: string) =>
      this.deps.invoke(id, instructionsContract, 'instructions', { actorId: actor.id });
    const standing = await standingInstructions(this.deps.actors(), this.deps.skills(), ask);
    return withInstructions(request.messages, standing);
  }
}
