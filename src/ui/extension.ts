import "./l10n"; // First, see `setTranslations`.

import { rm } from "node:fs/promises";
import * as vscode from "vscode";
import { t } from "../core/l10n";
import type { FileChange, ReviewTarget } from "../core/model";
import type { Part } from "../core/notes";
import { snapshotsDirectory } from "../review/store";
import { AgentPage } from "./agentPage";
import { AgentTree } from "./agentTree";
import { ChangesView } from "./changesView";
import { DiscussionsView } from "./discussionsView";
import { GeneratedDocuments, openOnDisk, RevisionFiles } from "./documents";
import { reportErrors } from "./errors";
import { GraphView } from "./graphView";
import { GuideCanvas } from "./guideCanvas";
import { GuideController } from "./guideController";
import { NotesView } from "./notesView";
import { PullRequestsView } from "./pullRequestsView";
import { Repositories } from "./repositories";
import { ReviewController } from "./reviewController";
import { editPrompt, onDidChangeSettings } from "./settings";
import { Threads } from "./threads";

let controllers: { close(): Promise<void> }[] = [];

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const { subscriptions, storageUri } = context;
  if (!storageUri) return; // Without a folder there is no repository to review.
  await rm(snapshotsDirectory(storageUri.fsPath), { recursive: true, force: true });

  const repositories = await Repositories.create(subscriptions);
  subscriptions.push(new RevisionFiles(repositories).register());
  const openFile = { title: t("Open Diff"), command: "reviewBuddy.openFile" };
  const showOverview = { title: t("Show Overview"), command: "reviewBuddy.showOverview" };
  const changes = new ChangesView(subscriptions, openFile, showOverview);
  const documents = new GeneratedDocuments();
  const notes = new NotesView(context.extensionUri);
  const discussions = new DiscussionsView();
  const callouts = new Threads("reviewBuddy.guide", t("Code Review Buddy Guide"));
  const canvas = new GuideCanvas(context.extensionUri, (path, line) => guide.openCode(path, line));
  const guide: GuideController = new GuideController(storageUri.fsPath, {
    tree: new AgentTree("reviewBuddy.guide", subscriptions),
    ...{ threads: callouts, canvas, discussions },
  });
  const views = { changes, notes, documents, guide, discussions };
  const reviews = new ReviewController(context, storageUri.fsPath, views);
  controllers = [reviews, guide];

  const agentPage = new AgentPage(context.extensionUri);

  const requireRepository = () => {
    if (repositories.current) return repositories.current;
    throw new Error(t("Open a folder with a Git repository first."));
  };
  const open = async (target: ReviewTarget) => {
    const repo = requireRepository();
    graph.select(target.kind === "commit" ? target.sha : undefined);
    await reviews.open(repo, target);
  };
  const graph = new GraphView(context, repositories, (sha) =>
    reportErrors(open({ kind: "commit", sha })),
  );
  const pullRequests = new PullRequestsView(
    subscriptions,
    repositories,
    "reviewBuddy.openPullRequest",
    "reviewBuddy.loadMorePullRequests",
  );

  const commands: Record<string, (...args: never[]) => unknown> = {
    selectRepository: () => repositories.pick(),
    filterBranches: () => graph.filterBranches(),
    reloadGraph: () => graph.reload(),
    searchPullRequests: () => pullRequests.search(),
    reloadPullRequests: () => pullRequests.reload(),
    loadMorePullRequests: () => pullRequests.loadMore(),
    openPullRequest: async (number?: number) => {
      const chosen = number ?? (await askPullRequestNumber());
      if (chosen) await open({ kind: "pullRequest", number: chosen });
    },
    openChanges: () => reviews.openChanges(),
    openFile: (file: FileChange) => reviews.openFile(file),
    openOnDisk,
    showOverview: () => reviews.showOverview(),
    hideTests: () => reviews.setTestsHidden(true),
    showTests: () => reviews.setTestsHidden(false),
    refresh: () => reviews.refresh(),
    stop: () => reviews.stop(),
    regenerate: () => reviews.regenerate(),
    explainChange: () => reviews.explainChange(),
    togglePart: (key: string, part: Part) => notes.togglePart(key, part),
    askAboutCode: () => discussions.askAboutSelection(),
    submitQuestion: (reply: vscode.CommentReply) => discussions.submit(reply),
    stopAnswer: (thread: vscode.CommentThread) => discussions.stop(thread),
    deleteDiscussion: (thread: vscode.CommentThread) => discussions.remove(thread),
    guideThroughChange: () => reviews.guideThroughChange(),
    askQuestion: () => guide.ask(requireRepository()),
    refreshGuide: () => reviews.refreshGuide(),
    recreateGuide: () => guide.recreate(),
    stopGuide: () => guide.stop(),
    openCanvas: (callout?: string) => guide.openCanvas(callout),
    openCode: (path: string, line: number) => guide.openCode(path, line),
    editPrompt,
    configureAgent: () => agentPage.open(),
  };
  for (const [name, handler] of Object.entries(commands)) {
    const run = (...args: never[]) => reportErrors(Promise.resolve().then(() => handler(...args)));
    subscriptions.push(vscode.commands.registerCommand(`reviewBuddy.${name}`, run));
  }

  subscriptions.push(
    ...[notes, callouts, discussions, documents.register()],
    onDidChangeSettings(() => {
      reviews.render();
      agentPage.render();
    }),
    vscode.window.registerWebviewViewProvider("reviewBuddy.graph", graph, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );
}

export async function deactivate(): Promise<void> {
  await Promise.allSettled(controllers.map((controller) => controller.close()));
}

async function askPullRequestNumber(): Promise<number | undefined> {
  const input = await vscode.window.showInputBox({
    title: t("Open Pull Request"),
    prompt: t("Pull request number"),
    validateInput: (text) => (/^#?\d+$/.test(text.trim()) ? undefined : t("Enter a number")),
  });
  return input ? Number(input.trim().replace("#", "")) : undefined;
}
