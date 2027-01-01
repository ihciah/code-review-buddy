import { posix } from "node:path";
import * as vscode from "vscode";
import { type PlacedCallout, type PlacedGuide, ROLE_NAMES, type Role } from "../core/guide";
import { t } from "../core/l10n";
import type { TreeNode } from "./agentTree";

/** Takes a path and a 0-based line. */
export const OPEN_CODE = "reviewBuddy.openCode";

const ROLE_COLORS: Record<Role, string> = {
  core: "charts.green",
  supporting: "charts.purple",
  plumbing: "charts.foreground",
  contract: "charts.blue",
  test: "charts.red",
};

/** Arranges a guide from coarse to fine: main points, reading order, then folders down to code. */
export function buildGuideTree(guide: PlacedGuide): TreeNode[] {
  const callouts = new Map(guide.callouts.map((callout) => [callout.id, callout]));
  return [
    {
      ...{ label: t("Summary"), expanded: true },
      children: guide.summary.map(({ text, refs }) => ({
        ...{ label: plain(text), icon: new vscode.ThemeIcon("lightbulb") },
        tooltip: new vscode.MarkdownString(text),
        children: refs.flatMap((id) => calloutNode(callouts.get(id))),
      })),
    },
    {
      ...{ label: t("Tour"), expanded: true },
      children: guide.tour.flatMap((id, i) =>
        calloutNode(callouts.get(id)).map((node) => ({
          ...node,
          label: `${i + 1}. ${node.label}`,
        })),
      ),
    },
    { label: t("Files"), children: folderNodes(guide) },
    {
      label: t("External Systems"),
      children: guide.externals.map(({ name, role }) => ({
        ...{ label: plain(name), description: plain(role), icon: new vscode.ThemeIcon("globe") },
      })),
    },
  ].filter(({ children }) => children.length > 0);
}

function folderNodes(guide: PlacedGuide): TreeNode[] {
  const callouts = Map.groupBy(guide.callouts, ({ path }) => path);
  const folders = Map.groupBy(guide.files, ({ path }) => posix.dirname(path));
  return [...folders].map(([folder, files]) => ({
    ...{ label: folder === "." ? "/" : folder, icon: vscode.ThemeIcon.Folder, expanded: true },
    children: files.map(({ path, role }) => {
      const inFile = (callouts.get(path) ?? []).toSorted((a, b) => a.line - b.line);
      return {
        ...{ label: posix.basename(path), description: plain(role), tooltip: path },
        ...{ icon: vscode.ThemeIcon.File, command: openCode(path, inFile[0]?.line ?? 0) },
        children: inFile.flatMap((callout) => calloutNode(callout)),
      };
    }),
  }));
}

function calloutNode(callout: PlacedCallout | undefined): TreeNode[] {
  if (!callout) return [];
  const icon = callout.gotcha ? "warning" : "circle-filled";
  const color = callout.gotcha ? "charts.orange" : ROLE_COLORS[callout.role];
  return [
    {
      label: plain(callout.title),
      description: `${posix.basename(callout.path)}:${callout.line + 1}`,
      tooltip: new vscode.MarkdownString(`${ROLE_NAMES[callout.role]}\n${callout.body}`),
      icon: new vscode.ThemeIcon(icon, new vscode.ThemeColor(color)),
      command: openCode(callout.path, callout.line),
    },
  ];
}

function openCode(...place: [path: string, line: number]): vscode.Command {
  return { title: t("Open"), command: OPEN_CODE, arguments: place };
}

/** Tree labels cannot render Markdown. */
function plain(markdown: string): string {
  return markdown.replaceAll("`", "").replaceAll("**", "");
}
