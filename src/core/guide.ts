import { t } from "./l10n";
export type Role = "core" | "supporting" | "plumbing" | "contract" | "test";
export type LinkKind = "call" | "http" | "data";

export const ROLE_NAMES: Record<Role, string> = {
  core: t("core"),
  supporting: t("supporting"),
  plumbing: t("plumbing"),
  contract: t("contract"),
  test: t("test"),
};

/** An explanation attached to a piece of code. */
export interface Callout {
  id: string;
  path: string;
  /** Text copied from the file. Decides the position, so the agent never states line numbers. */
  quote: string;
  /** Text copied from the last line, for a block that is longer than the quote. */
  until?: string;
  role: Role;
  /** The code behaves differently from what a reader would assume. */
  gotcha?: boolean;
  title: string;
  body: string;
}

export interface GuideLink {
  /** Id of a callout or of an external system. */
  from: string;
  to: string;
  /** Text copied from the line where it happens, if that is not the first line of `from`. */
  at?: string;
  kind: LinkKind;
  label: string;
}

export interface External {
  id: string;
  name: string;
  role: string;
}

/** A guided explanation of a piece of functionality, as written by the agent. */
export interface Guide {
  /** `refs` are ids of callouts. */
  summary: { text: string; refs: string[] }[];
  files: { path: string; role: string }[];
  externals: External[];
  callouts: Callout[];
  links: GuideLink[];
  /** Callout ids in reading order. */
  tour: string[];
}

/** A place in a file or, without a line, a whole file or external system. Lines are 0-based. */
export interface Spot {
  /** Path of a file, or `externalNode` of an external system. */
  node: string;
  line?: number;
}

export interface PlacedCallout extends Callout {
  line: number;
  endLine: number;
}

export interface PlacedLink extends GuideLink {
  id: string;
  source: Spot;
  target: Spot;
}

export interface GuideFile {
  path: string;
  role: string;
  lines: string[];
}

/** A guide whose references all resolve to existing code. */
export interface PlacedGuide extends Omit<Guide, "files" | "callouts" | "links"> {
  files: GuideFile[];
  callouts: PlacedCallout[];
  links: PlacedLink[];
  /** How many callouts were left out because their quote does not occur exactly once. */
  dropped: number;
}

export type ReadFile = (path: string) => Promise<string>;

/** Paths of files are relative, so none of them looks like this. */
export function externalNode(id: string): string {
  return `//${id}`;
}

/** Finds every quote in the code and removes whatever does not resolve or repeats an id. */
export async function placeGuide(guide: Guide, read: ReadFile): Promise<PlacedGuide> {
  const contents = await readAll([...guide.files, ...guide.callouts], read);
  const used = new Set(guide.externals.map(({ id }) => id));
  const callouts = guide.callouts.flatMap((callout) => {
    const position = locate(contents.get(callout.path) ?? "", callout);
    if (!position || used.has(callout.id)) return [];
    used.add(callout.id);
    return [{ ...callout, ...position }];
  });
  const known = new Set(callouts.map(({ id }) => id));
  return {
    summary: guide.summary.map(({ text, refs }) => ({
      text,
      refs: refs.filter((id) => known.has(id)),
    })),
    files: listFiles(guide, callouts, contents),
    externals: guide.externals,
    callouts,
    links: placeLinks(guide, callouts, contents),
    tour: guide.tour.filter((id) => known.has(id)),
    dropped: guide.callouts.length - callouts.length,
  };
}

async function readAll(files: { path: string }[], read: ReadFile): Promise<Map<string, string>> {
  const paths = [...new Set(files.map(({ path }) => path))];
  const contents = await Promise.allSettled(paths.map(read));
  return new Map(
    contents.flatMap((result, i) =>
      result.status === "fulfilled" ? [[paths[i] ?? "", normalize(result.value)]] : [],
    ),
  );
}

function listFiles(guide: Guide, callouts: Callout[], contents: Map<string, string>): GuideFile[] {
  const roles = new Map(guide.files.map(({ path, role }) => [path, role]));
  for (const { path } of callouts) if (!roles.has(path)) roles.set(path, "");
  return [...roles].flatMap(([path, role]) => {
    const content = contents.get(path);
    if (content === undefined) return [];
    return [{ path, role, lines: content.replace(/\n$/, "").split("\n") }];
  });
}

function placeLinks(
  { links, externals }: Guide,
  callouts: PlacedCallout[],
  contents: Map<string, string>,
): PlacedLink[] {
  const spots = new Map<string, Spot>([
    ...externals.map(({ id }) => [id, { node: externalNode(id) }] as const),
    ...callouts.map(({ id, path, line }) => [id, { node: path, line }] as const),
  ]);
  return links.flatMap((link, i) => {
    const [source, target] = [spots.get(link.from), spots.get(link.to)];
    if (!source || !target) return [];
    const line = lineAfter(contents.get(source.node) ?? "", link.at, source.line) ?? source.line;
    return [{ ...link, id: `link-${i}`, source: { ...source, line }, target }];
  });
}

/** The lines from the only occurrence of the quote to the end of the callout. */
function locate(
  text: string,
  { quote, until }: Callout,
): { line: number; endLine: number } | undefined {
  const target = trimLines(quote);
  const start = target ? text.indexOf(target) : -1;
  if (start < 0 || text.indexOf(target, start + 1) >= 0) return undefined;
  const line = countLines(text.slice(0, start));
  const quoted = line + countLines(target);
  return { line, endLine: lineAfter(text, until, quoted) ?? quoted };
}

/** The line of the first occurrence of `quote` that is not before `line`. */
function lineAfter(text: string, quote: string | undefined, line = 0): number | undefined {
  const target = trimLines(quote ?? "");
  if (!target) return undefined;
  const offset = text.split("\n", line).join("\n").length;
  const start = text.indexOf(target, offset);
  return start < 0 ? undefined : countLines(text.slice(0, start));
}

function normalize(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

function trimLines(quote: string): string {
  return normalize(quote).replace(/^\n+|\n+$/g, "");
}

function countLines(text: string): number {
  return text.split("\n").length - 1;
}
