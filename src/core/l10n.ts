/** Translations by English text, as in `l10n/bundle.l10n.*.json`. */
export type Translations = Record<string, string>;

let translations: Translations = {};

/** Has to run before other modules load, because some translate their constants right away. */
export function setTranslations(bundle: Translations | undefined): void {
  translations = bundle ?? {};
}

/**
 * Translates a text and fills in `{0}`, `{1}` and so on. Unlike `vscode.l10n`, this also works in
 * webviews and in code that does not depend on VS Code. The text has to be a literal, so that a
 * test can find it.
 */
export function t(text: string, ...values: (string | number)[]): string {
  const translated = translations[text] ?? text;
  return translated.replace(/\{(\d+)\}/g, (placeholder, i) => `${values[i] ?? placeholder}`);
}
