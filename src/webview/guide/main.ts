import "../l10n"; // First, see `setTranslations`.

import { t } from "../../core/l10n";
import { create } from "../dom";
import { Canvas } from "./canvas";
import type { FromCanvas, ToCanvas } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: FromCanvas): void };

const vscode = acquireVsCodeApi();
let canvas: Canvas | undefined;
/** Messages take effect one after the other, because drawing takes a moment. */
let queue: Promise<void> = Promise.resolve();

window.addEventListener("message", ({ data }: MessageEvent<ToCanvas>) => {
  queue = queue.then(() => receive(data)).catch(showMessage);
});
vscode.postMessage({ type: "ready" });

async function receive(message: ToCanvas): Promise<void> {
  if (message.type === "reveal") return canvas?.reveal(message.callout);
  canvas?.close();
  canvas = undefined;
  if (!message.data) {
    showMessage(t("There is no guide yet."));
    return;
  }
  canvas = new Canvas(message.data, (path, line) =>
    vscode.postMessage({ type: "openCode", path, line }),
  );
  await canvas.open(document.body);
}

function showMessage(message: unknown): void {
  document.body.replaceChildren(create("p", "message", `${message}`));
}
