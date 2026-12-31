import type { Edge, GraphRow } from "../../core/graphLayout";
import { create, createSvg } from "../dom";
import type { CommitRow, ToExtension, ToWebview } from "./protocol";

declare function acquireVsCodeApi(): { postMessage(message: ToExtension): void };

const ROW_HEIGHT = 24;
const COLUMN_WIDTH = 12;
const COLORS = ["blue", "green", "orange", "purple", "red", "yellow"];

const vscode = acquireVsCodeApi();
const search = document.querySelector("input") as HTMLInputElement;
const viewport = document.getElementById("viewport") as HTMLElement;
const list = document.getElementById("list") as HTMLElement;

let rows: CommitRow[] = [];
let done = false;
let waiting = false;
let selected: string | undefined;

window.addEventListener("message", ({ data }: MessageEvent<ToWebview>) => {
  switch (data.type) {
    case "reset":
      rows = [];
      done = false;
      waiting = false;
      viewport.scrollTop = 0;
      break;
    case "rows":
      rows.push(...data.rows);
      done = data.done;
      waiting = false;
      break;
    case "select":
      selected = data.sha;
      break;
  }
  render();
});

search.addEventListener("input", () => vscode.postMessage({ type: "search", query: search.value }));
viewport.addEventListener("scroll", render);
new ResizeObserver(render).observe(viewport);
list.addEventListener("click", (event) => open(event.target as Element));
list.addEventListener("keydown", (event) => {
  if (event.key === "Enter") open(event.target as Element);
});
vscode.postMessage({ type: "ready" });

function open(target: Element): void {
  const sha = target.closest<HTMLElement>(".row")?.dataset.sha;
  if (sha) vscode.postMessage({ type: "open", sha });
}

/** Only the visible rows exist in the DOM. Reaching the end of the loaded rows requests more. */
function render(): void {
  const first = Math.floor(viewport.scrollTop / ROW_HEIGHT);
  const last = Math.ceil((viewport.scrollTop + viewport.clientHeight) / ROW_HEIGHT);
  list.style.height = `${rows.length * ROW_HEIGHT}px`;
  list.replaceChildren(...rows.slice(first, last).map((row, i) => renderRow(row, first + i)));
  if (last >= rows.length && !done && !waiting && viewport.clientHeight > 0) {
    waiting = true;
    vscode.postMessage({ type: "more" });
  }
}

function renderRow(row: CommitRow, index: number): HTMLElement {
  const [subject = ""] = row.message.split("\n");
  const date = new Date(row.date * 1000);
  const element = create("div", row.sha === selected ? "row selected" : "row");
  element.dataset.sha = row.sha;
  element.tabIndex = 0;
  element.style.top = `${index * ROW_HEIGHT}px`;
  element.title = `${row.message}\n\n${row.author}, ${date.toLocaleString()}\n${row.sha}`;
  if (row.graph) element.append(renderGraph(row.graph));
  element.append(
    ...row.refs.map(renderRef),
    create("span", "subject", subject),
    create("span", "author", row.author),
    create("span", "date", date.toLocaleDateString()),
  );
  return element;
}

function renderRef(ref: string): HTMLElement {
  const isHead = ref.startsWith("HEAD");
  const name = ref.replace(/^HEAD -> /, "").replace(/^(tag: )?refs\/(heads|remotes|tags)\//, "");
  return create("span", isHead ? "ref head" : "ref", name);
}

function renderGraph(graph: GraphRow): SVGElement {
  const middle = ROW_HEIGHT / 2;
  const svg = createSvg("svg", { width: graph.width * COLUMN_WIDTH, height: ROW_HEIGHT });
  svg.append(
    ...graph.above.map((edge) => renderEdge(edge, 0, middle)),
    ...graph.below.map((edge) => renderEdge(edge, middle, ROW_HEIGHT)),
    createSvg("circle", { cx: x(graph.column), cy: middle, r: 3.5, fill: color(graph.column) }),
  );
  return svg;
}

function renderEdge({ from, to, color: lane }: Edge, top: number, bottom: number): SVGElement {
  const bend = (top + bottom) / 2;
  const d = `M${x(from)} ${top}C${x(from)} ${bend} ${x(to)} ${bend} ${x(to)} ${bottom}`;
  return createSvg("path", { d, stroke: color(lane), fill: "none", "stroke-width": 1.5 });
}

function x(column: number): number {
  return (column + 0.5) * COLUMN_WIDTH;
}

function color(lane: number): string {
  return `var(--vscode-charts-${COLORS[lane % COLORS.length]})`;
}
