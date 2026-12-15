/** The browser can't open its storage for this site at all (Chrome: "opening backing store"). */
export function isBrokenStorage(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === 'UnknownError' || /backing store/i.test(error.message))
  );
}

/** What to tell the person when saving or loading fails. */
export function failureMessage(error: unknown): string {
  if (!isBrokenStorage(error)) return `Something went wrong: ${String(error)}`;
  return [
    "Your browser can't open Virtuocity's storage on this computer: its saved data for this site is damaged, so Virtuocity can neither read nor replace it.",
    '',
    'To fix it, clear the data for this site: click the icon left of the address bar, open Site settings and choose Delete data (in other browsers: Clear site data / cookies and site data). Then reload and use Load all again.',
    '',
    'This also removes your API keys, so have them at hand to enter again.',
    '',
    `(Browser message: ${String(error)})`,
  ].join('\n');
}
