import type { CallStats, Complete } from '@virtuocity/core';
import type { TemplateSegment } from './parser';
import { scanTemplate } from './parser';

export type { TemplateSegment } from './parser';

export type ParsedTemplate =
  | { readonly ok: true; readonly segments: readonly TemplateSegment[] }
  | { readonly ok: false; readonly errors: readonly string[] };

export interface PlaceholderEvalContext {
  readonly complete: Complete;
  readonly random: () => number;
  readonly recordStats: (stats: CallStats) => void;
}

/** One registered premise placeholder command. Add new commands to `PLACEHOLDER_COMMANDS`. */
export interface PlaceholderCommand {
  validate(args: readonly string[], line: number): readonly string[];
  evaluate(args: readonly string[], ctx: PlaceholderEvalContext): Promise<string>;
}

/** Splits `raw` on `separator`, trimming whitespace and dropping empty entries. */
export function splitOptions(raw: string, separator: string): string[] {
  return raw
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

function pickUniform(options: readonly string[], random: () => number): string {
  const clamped = Math.min(Math.max(random(), 0), 1 - Number.EPSILON);
  const index = Math.floor(clamped * options.length);
  return options[index] ?? options[0] ?? '';
}

function validateSelectOneFrom(args: readonly string[], line: number): readonly string[] {
  if (args.length !== 2) {
    return [
      `Line ${line}: SELECT_ONE_FROM expects 2 arguments ("<items>", "<separator>"), got ${args.length}.`,
    ];
  }
  const items = args[0] ?? '';
  const separator = args[1] ?? '';
  if (separator.length === 0) {
    return [`Line ${line}: SELECT_ONE_FROM separator must not be empty.`];
  }
  const options = splitOptions(items, separator);
  if (options.length < 2) {
    return [
      `Line ${line}: SELECT_ONE_FROM needs at least 2 non-empty options separated by ${JSON.stringify(separator)}, found ${options.length}.`,
    ];
  }
  return [];
}

const selectOneFromCommand: PlaceholderCommand = {
  validate: validateSelectOneFrom,
  evaluate(args, ctx) {
    const errors = validateSelectOneFrom(args, 1);
    if (errors.length > 0) return Promise.reject(new Error(errors.join(' ')));
    const options = splitOptions(args[0] ?? '', args[1] ?? '');
    return Promise.resolve(pickUniform(options, ctx.random));
  },
};

function validateSelectOneFromRequest(args: readonly string[], line: number): readonly string[] {
  if (args.length !== 2) {
    return [
      `Line ${line}: SELECT_ONE_FROM_REQUEST expects 2 arguments ("<prompt>", "<separator>"), got ${args.length}.`,
    ];
  }
  const errors: string[] = [];
  if ((args[0] ?? '').trim().length === 0) {
    errors.push(`Line ${line}: SELECT_ONE_FROM_REQUEST prompt must not be empty.`);
  }
  if ((args[1] ?? '').length === 0) {
    errors.push(`Line ${line}: SELECT_ONE_FROM_REQUEST separator must not be empty.`);
  }
  return errors;
}

function requestSystemMessage(separator: string): string {
  return [
    'Follow the user request and output ONLY the requested options separated by the exact separator below.',
    `Separator: ${JSON.stringify(separator)}`,
    'Do not include any preamble, explanation, numbering, bullet points, quotes, or extra text before or after the options.',
  ].join('\n');
}

const selectOneFromRequestCommand: PlaceholderCommand = {
  validate: validateSelectOneFromRequest,
  async evaluate(args, ctx) {
    const errors = validateSelectOneFromRequest(args, 1);
    if (errors.length > 0) throw new Error(errors.join(' '));
    const prompt = (args[0] ?? '').trim();
    const separator = args[1] ?? '';
    const result = await ctx.complete({
      modality: 'text',
      withoutInstructions: true,
      messages: [
        { role: 'system', content: requestSystemMessage(separator) },
        { role: 'user', content: prompt },
      ],
    });
    ctx.recordStats(result.stats);
    const reply = result.text.trim();
    if (!reply) {
      throw new Error('SELECT_ONE_FROM_REQUEST received an empty reply from the model.');
    }
    if (!reply.includes(separator)) {
      throw new Error(
        `SELECT_ONE_FROM_REQUEST reply did not contain the separator ${JSON.stringify(separator)}.`,
      );
    }
    const options = splitOptions(reply, separator);
    if (options.length < 2) {
      throw new Error(
        `SELECT_ONE_FROM_REQUEST expected at least 2 non-empty options separated by ${JSON.stringify(separator)}, got ${options.length}.`,
      );
    }
    return pickUniform(options, ctx.random);
  },
};

/** Built-in placeholder commands, keyed by command name. */
export const PLACEHOLDER_COMMANDS: Readonly<Record<string, PlaceholderCommand>> = {
  SELECT_ONE_FROM: selectOneFromCommand,
  SELECT_ONE_FROM_REQUEST: selectOneFromRequestCommand,
};

function lookupCommand(
  commands: Readonly<Record<string, PlaceholderCommand>>,
  name: string,
): PlaceholderCommand | undefined {
  return Object.hasOwn(commands, name) ? commands[name] : undefined;
}

/** Parses and validates a premise template, reporting syntax and command errors. */
export function parseTemplate(
  source: string,
  commands: Readonly<Record<string, PlaceholderCommand>> = PLACEHOLDER_COMMANDS,
): ParsedTemplate {
  const scanned = scanTemplate(source);
  if (!scanned.ok) return { ok: false, errors: [scanned.error] };
  const errors: string[] = [];
  for (const segment of scanned.segments) {
    if (segment.kind !== 'command') continue;
    const command = lookupCommand(commands, segment.name);
    if (!command) {
      errors.push(`Line ${segment.line}: unknown placeholder command "${segment.name}".`);
    } else {
      errors.push(...command.validate(segment.args, segment.line));
    }
  }
  return errors.length > 0 ? { ok: false, errors } : { ok: true, segments: scanned.segments };
}

/** Evaluates a validated premise template into its final text. */
export async function evaluateTemplate(
  source: string,
  ctx: PlaceholderEvalContext,
  commands: Readonly<Record<string, PlaceholderCommand>> = PLACEHOLDER_COMMANDS,
): Promise<string> {
  const parsed = parseTemplate(source, commands);
  if (!parsed.ok) throw new Error(`The premise cannot run. ${parsed.errors.join(' ')}`);
  const parts: string[] = [];
  for (const segment of parsed.segments) {
    if (segment.kind === 'text') {
      parts.push(segment.text);
      continue;
    }
    const command = lookupCommand(commands, segment.name);
    if (!command) throw new Error(`Unknown placeholder command "${segment.name}".`);
    parts.push(await command.evaluate(segment.args, ctx));
  }
  return parts.join('');
}
