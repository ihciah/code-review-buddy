import type { LineChanges } from "../../core/diff";
import {
  externalNode,
  type GuideFile,
  type PlacedCallout,
  type PlacedLink,
  type Role,
  type Spot,
} from "../../core/guide";
import { t } from "../../core/l10n";
import type { CanvasData } from "./protocol";

interface Connections {
  id: string;
  outgoing: PlacedLink[];
  incoming: PlacedLink[];
}

export interface FileNode extends GuideFile, Connections {
  kind: "file";
  name: string;
  changes: LineChanges;
  /** From top to bottom. */
  callouts: PlacedCallout[];
}

export interface ExternalNode extends Connections {
  kind: "external";
  name: string;
  role: string;
}

export type GuideNode = FileNode | ExternalNode;

export interface Folder {
  id: string;
  label: string;
  external: boolean;
  folders: Folder[];
  /** Ids of the nodes directly inside. */
  nodes: string[];
}

/** The guide, indexed for drawing. */
export interface GuideModel extends CanvasData {
  nodes: Map<string, GuideNode>;
  folders: Folder[];
  callouts: Map<string, PlacedCallout>;
  links: Map<string, PlacedLink>;
}

const NO_CHANGES: LineChanges = { added: [], removed: [] };

export function buildModel(data: CanvasData): GuideModel {
  const { files, externals, callouts, links } = data.guide;
  const changes = new Map(Object.entries(data.changes));
  const connect = (id: string) => ({
    id,
    outgoing: links.filter(({ source }) => source.node === id),
    incoming: links.filter(({ target }) => target.node === id),
  });
  const fileNodes = files.map(
    (file): FileNode => ({
      ...{ ...file, ...connect(file.path), kind: "file", name: baseName(file.path) },
      changes: changes.get(file.path) ?? NO_CHANGES,
      callouts: callouts
        .filter(({ path }) => path === file.path)
        .sort((a, b) => a.line - b.line || a.endLine - b.endLine),
    }),
  );
  const externalNodes = externals.map(
    ({ id, name, role }): ExternalNode => ({
      ...{ ...connect(externalNode(id)), kind: "external", name, role },
    }),
  );
  return {
    ...data,
    nodes: new Map([...fileNodes, ...externalNodes].map((node) => [node.id, node])),
    folders: [
      ...(files.length > 0 ? [buildFolders(data.repository, files)] : []),
      ...(externals.length > 0 ? [externalFolder(externalNodes)] : []),
    ],
    callouts: new Map(callouts.map((callout) => [callout.id, callout])),
    links: new Map(links.map((link) => [link.id, link])),
  };
}

function buildFolders(repository: string, files: GuideFile[]): Folder {
  const root = newFolder("/", `${repository}/`);
  for (const { path } of files) {
    const names = path.split("/").slice(0, -1);
    names.reduce(openFolder, root).nodes.push(path);
  }
  return collapse(root);
}

function openFolder(parent: Folder, name: string): Folder {
  const id = `${parent.id}${name}/`;
  const known = parent.folders.find((folder) => folder.id === id);
  if (known) return known;
  const folder = newFolder(id, `${name}/`);
  parent.folders.push(folder);
  return folder;
}

/** Merges folders that contain nothing but another folder. */
function collapse(folder: Folder): Folder {
  const [only, ...others] = folder.folders;
  if (only && others.length === 0 && folder.nodes.length === 0) {
    return collapse({ ...only, label: folder.label + only.label });
  }
  return { ...folder, folders: folder.folders.map(collapse) };
}

function newFolder(id: string, label: string): Folder {
  return { id, label, external: false, folders: [], nodes: [] };
}

function externalFolder(nodes: ExternalNode[]): Folder {
  const folder = newFolder(externalNode(""), t("External"));
  return { ...folder, external: true, nodes: nodes.map(({ id }) => id) };
}

/** The line that represents a node as a whole. */
export function entryLine(node: GuideNode | undefined): number | undefined {
  return node?.kind === "file" ? node.callouts[0]?.line : undefined;
}

/** `file.ts:12`, or the name of an external system. */
export function describeSpot({ nodes }: GuideModel, { node, line }: Spot): string {
  const name = nodes.get(node)?.name ?? node;
  return line === undefined ? name : `${name}:${line + 1}`;
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

const PRIORITY: Role[] = ["core", "contract", "supporting", "test", "plumbing"];

/** The callouts on a line, the most important one first. */
export function calloutsAt(callouts: PlacedCallout[], line: number): PlacedCallout[] {
  return callouts
    .filter((callout) => callout.line <= line && line <= callout.endLine)
    .sort((a, b) => PRIORITY.indexOf(a.role) - PRIORITY.indexOf(b.role));
}

/** What is emphasized while everything else is dimmed. */
export interface Focus {
  nodes: Set<string>;
  callouts: Set<string>;
  links: Set<string>;
}

/** The callouts together with the links between them, or with all links that touch them. */
export function focusOn(model: GuideModel, ids: string[], links: "between" | "touching"): Focus {
  const callouts = new Set(ids);
  const isInside = (id: string) => callouts.has(id) || !model.callouts.has(id);
  const isRelevant = ({ from, to }: PlacedLink) =>
    (callouts.has(from) || callouts.has(to)) &&
    (links === "touching" || (isInside(from) && isInside(to)));
  const relevant = [...model.links.values()].filter(isRelevant);
  return {
    callouts,
    links: new Set(relevant.map(({ id }) => id)),
    nodes: new Set([
      ...ids.flatMap((id) => model.callouts.get(id)?.path ?? []),
      ...relevant.flatMap(({ source, target }) => [source.node, target.node]),
    ]),
  };
}
