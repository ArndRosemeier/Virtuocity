import type { Operation } from './oplog';
import type { SessionRuntime } from './runtime';
import { isTranscriptAppend, postingOperation } from './transcript';

const isActing = (session: SessionRuntime, actorId: string) =>
  [...session.speakers(), ...session.askable()].some((a) => a.id === actorId);

/** Whether `messageId` is at the start of the transcript and only opening actors precede it. */
function isLeadingOpening(session: SessionRuntime, messageId: string): boolean {
  const messages = session.transcript();
  const index = messages.findIndex((m) => m.id === messageId);
  if (index < 0) return false;
  const openers = new Set(session.openers().map((a) => a.id));
  return messages.slice(0, index + 1).every((m) => openers.has(m.actorId));
}

/** The first leading hidden opening op before `posting`, when only hidden openings precede it. */
function hiddenOpeningStart(session: SessionRuntime, posting: Operation): Operation | undefined {
  const openers = new Set(session.openers().map((a) => a.id));
  const path = session.workspace.log.path();
  const prior = path.slice(0, path.indexOf(posting)).filter(isTranscriptAppend);
  if (prior.length === 0) return undefined;
  const allHidden = prior.every((op) => Boolean(op.hiddenFrom?.length) && openers.has(op.actorId));
  return allHidden ? prior[0] : undefined;
}

/** The message's author, when it takes turns, acts on request, or opened the session. */
export function retryable(session: SessionRuntime, messageId: string): string | undefined {
  const message = session.transcript().find((m) => m.id === messageId);
  if (!message) return undefined;
  if (isActing(session, message.actorId) || isLeadingOpening(session, messageId)) {
    return message.actorId;
  }
  return undefined;
}

/**
 * Lets a message's author answer again: all state rewinds to just before the
 * message (or before leading hidden openings so `firstStep` runs afresh). The
 * old answer and everything after it stay as an earlier version (see `versions.ts`).
 */
export async function retryMessage(session: SessionRuntime, messageId: string): Promise<void> {
  const actorId = retryable(session, messageId);
  if (!actorId) throw new Error('Only a message from an actor that takes turns can be retried.');
  if (!isActing(session, actorId)) {
    const first = session.transcript()[0];
    if (first) await session.rewindToMessage(first.id, { before: true, keepBranch: true });
    await session.begin();
    return;
  }
  const posting = postingOperation(session.workspace.log, messageId);
  const hidden = hiddenOpeningStart(session, posting);
  await session.workspace.rewindTo(hidden ? hidden.parentId : posting.parentId, {
    keepBranch: true,
  });
  await session.runTurn(actorId);
}
