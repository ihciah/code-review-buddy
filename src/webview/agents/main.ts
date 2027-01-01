import "../l10n"; // First, see `setTranslations`.

import type { AgentKind } from "../../adapters/agents/registry";
import { t } from "../../core/l10n";
import { create } from "../dom";
import { AgentCard } from "./card";
import type { ToExtension, ToWebview } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: ToExtension): void };

const vscode = acquireVsCodeApi();
const post = (message: ToExtension) => vscode.postMessage(message);
const cards = new Map<AgentKind, AgentCard>();

const list = create("div", "agents");
const detect = create("button", "", t("Detect Again"));
detect.type = "button";
detect.addEventListener("click", () => post({ type: "detect" }));
document.body.append(
  create("header", "", create("h1", "", t("Agent")), detect),
  create(
    "p",
    "hint",
    t("Choose who explains the code. The agent runs with its own account and plan."),
  ),
  list,
);

window.addEventListener("message", ({ data }: MessageEvent<ToWebview>) => {
  if (data.type === "detected") {
    cards.get(data.kind)?.show(data.detection);
    return;
  }
  for (const agent of data.agents) {
    const card = cards.get(agent.kind);
    if (card) {
      card.update(agent); // The same elements, so the focus stays where it is.
      continue;
    }
    const added = new AgentCard(agent, post);
    cards.set(agent.kind, added);
    list.append(added.element);
  }
});
post({ type: "ready" });
