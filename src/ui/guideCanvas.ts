import * as vscode from "vscode";
import { t } from "../core/l10n";
import type { CanvasData, FromCanvas, ToCanvas } from "../webview/guide/protocol";
import { reportErrors } from "./errors";
import { loadPage } from "./webviewPage";

/** The editor tab in which a guide is drawn. */
export class GuideCanvas {
  private panel: vscode.WebviewPanel | undefined;
  private data: CanvasData | undefined;
  private isReady = false;
  /** The callout to show once the page is ready. */
  private wanted: string | undefined;

  constructor(
    private readonly extension: vscode.Uri,
    private readonly openCode: (path: string, line: number) => Promise<void>,
  ) {}

  /** Draws another guide, if the tab is open. */
  update(data: CanvasData | undefined): void {
    this.data = data;
    if (this.panel) this.panel.title = titleOf(data);
    this.post({ type: "show", data });
  }

  /** Opens the tab, optionally at a callout. */
  open(callout?: string): void {
    this.wanted = callout;
    if (this.panel) this.panel.reveal();
    else this.create();
    this.showWanted();
  }

  private create(): void {
    this.panel = vscode.window.createWebviewPanel(
      ...(["reviewBuddy.guideCanvas", titleOf(this.data), vscode.ViewColumn.Active] as const),
      { retainContextWhenHidden: true },
    );
    this.panel.iconPath = {
      light: vscode.Uri.joinPath(this.extension, "media", "tab-light.svg"),
      dark: vscode.Uri.joinPath(this.extension, "media", "tab-dark.svg"),
    };
    this.panel.webview.onDidReceiveMessage((message: FromCanvas) =>
      reportErrors(this.receive(message)),
    );
    this.panel.onDidDispose(() => {
      this.panel = undefined;
      this.isReady = false;
    });
    loadPage(this.panel.webview, this.extension, "guide");
  }

  private async receive(message: FromCanvas): Promise<void> {
    if (message.type === "openCode") return this.openCode(message.path, message.line);
    this.isReady = true;
    this.post({ type: "show", data: this.data });
    this.showWanted();
  }

  private showWanted(): void {
    if (!this.isReady || !this.wanted) return;
    this.post({ type: "reveal", callout: this.wanted });
    this.wanted = undefined;
  }

  private post(message: ToCanvas): void {
    if (this.isReady) this.panel?.webview.postMessage(message);
  }
}

function titleOf(data: CanvasData | undefined): string {
  return data ? t("Guide: {0}", data.title) : t("Guide");
}
