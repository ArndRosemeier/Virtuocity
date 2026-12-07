/**
 * Syntax scanner for premise templates: plain text interspersed with
 * `{{COMMAND "arg1", "arg2"}}` placeholders. `\{{` produces a literal `{{`.
 */

export type TemplateSegment =
  | { readonly kind: 'text'; readonly text: string }
  | {
      readonly kind: 'command';
      readonly name: string;
      readonly args: readonly string[];
      readonly line: number;
    };

export type ScannedTemplate =
  | { readonly ok: true; readonly segments: readonly TemplateSegment[] }
  | { readonly ok: false; readonly error: string };

const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  '\\': '\\',
  n: '\n',
  t: '\t',
};

const COMMAND_NAME = /^[A-Za-z_][A-Za-z0-9_]*/;

function lineNumber(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i++) {
    if (source.charCodeAt(i) === 10) line++;
  }
  return line;
}

function skipWhitespace(source: string, from: number): number {
  let pos = from;
  while (pos < source.length && /\s/.test(source.charAt(pos))) pos++;
  return pos;
}

function readString(
  source: string,
  from: number,
  name: string,
):
  | { readonly ok: true; readonly value: string; readonly next: number }
  | { readonly ok: false; readonly error: string } {
  let pos = from + 1;
  let value = '';
  while (pos < source.length) {
    const ch = source.charAt(pos);
    if (ch === '"') return { ok: true, value, next: pos + 1 };
    if (ch === '\\' && pos + 1 < source.length) {
      const next = source.charAt(pos + 1);
      value += Object.hasOwn(ESCAPES, next) ? (ESCAPES[next] ?? next) : `\\${next}`;
      pos += 2;
    } else {
      value += ch;
      pos += 1;
    }
  }
  return {
    ok: false,
    error: `Line ${lineNumber(source, from)}: unclosed double-quoted string in {{${name} ...}}.`,
  };
}

function readArguments(
  source: string,
  from: number,
  name: string,
  startLine: number,
):
  | { readonly ok: true; readonly args: readonly string[]; readonly next: number }
  | { readonly ok: false; readonly error: string } {
  let pos = skipWhitespace(source, from);
  if (source.startsWith('}}', pos)) return { ok: true, args: [], next: pos + 2 };
  if (pos >= source.length) {
    return {
      ok: false,
      error: `Line ${startLine}: unclosed placeholder "{{${name} ..." (missing "}}").`,
    };
  }
  const args: string[] = [];
  for (;;) {
    if (source.charAt(pos) !== '"') {
      return {
        ok: false,
        error: `Line ${lineNumber(source, pos)}: expected a double-quoted argument "..." in {{${name} ...}}.`,
      };
    }
    const str = readString(source, pos, name);
    if (!str.ok) return str;
    args.push(str.value);
    pos = skipWhitespace(source, str.next);
    if (source.startsWith('}}', pos)) return { ok: true, args, next: pos + 2 };
    if (source.charAt(pos) === ',') {
      pos = skipWhitespace(source, pos + 1);
      continue;
    }
    if (pos >= source.length) {
      return {
        ok: false,
        error: `Line ${startLine}: unclosed placeholder "{{${name} ..." (missing "}}").`,
      };
    }
    return {
      ok: false,
      error: `Line ${lineNumber(source, pos)}: expected "," or "}}" after argument in {{${name} ...}}.`,
    };
  }
}

function readPlaceholder(
  source: string,
  from: number,
):
  | {
      readonly ok: true;
      readonly segment: Extract<TemplateSegment, { kind: 'command' }>;
      readonly next: number;
    }
  | { readonly ok: false; readonly error: string } {
  const startLine = lineNumber(source, from);
  const pos = skipWhitespace(source, from + 2);
  const name = COMMAND_NAME.exec(source.slice(pos))?.[0];
  if (!name) {
    return {
      ok: false,
      error: `Line ${startLine}: expected a placeholder command name after "{{".`,
    };
  }
  const parsed = readArguments(source, pos + name.length, name, startLine);
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    segment: { kind: 'command', name, args: parsed.args, line: startLine },
    next: parsed.next,
  };
}

/** Scans a premise template into plain text and placeholder command segments. */
export function scanTemplate(source: string): ScannedTemplate {
  const segments: TemplateSegment[] = [];
  let text = '';
  let pos = 0;
  const flush = () => {
    if (!text) return;
    segments.push({ kind: 'text', text });
    text = '';
  };
  while (pos < source.length) {
    if (source.startsWith('\\{{', pos)) {
      text += '{{';
      pos += 3;
    } else if (source.startsWith('{{', pos)) {
      flush();
      const found = readPlaceholder(source, pos);
      if (!found.ok) return found;
      segments.push(found.segment);
      pos = found.next;
    } else {
      text += source.charAt(pos);
      pos += 1;
    }
  }
  flush();
  return { ok: true, segments };
}
