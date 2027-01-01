import type { PullRequestSummary } from "../../adapters/github";
import { createSvg } from "../dom";

/** The start of each branch and where they meet, as in the icons of GitHub. */
const DOTS = { top: [4, 3.5], bottom: [4, 12.5], right: [12, 12.5], middle: [12, 8] } as const;

type Dot = keyof typeof DOTS;

const ICONS = {
  open: {
    dots: ["top", "bottom", "right"],
    lines: "M4 5.3v5.4M12 10.7V6Q12 3.5 9.5 3.5H7.6M9.5 1.5l-2 2 2 2",
  },
  draft: { dots: ["top", "bottom", "right"], lines: "M4 5.3v5.4M12 3.5v.2M12 7.4v.2" },
  closed: {
    dots: ["top", "bottom", "right"],
    lines: "M4 5.3v5.4M12 10.7V7.5M10.4 2l3.2 3.2M13.6 2l-3.2 3.2",
  },
  merged: { dots: ["top", "bottom", "middle"], lines: "M4 5.3v5.4M4 5.3Q4.6 8 10.2 8" },
  stack: { dots: [], lines: "M8 2l6 3-6 3-6-3zM2 8l6 3 6-3M2 11l6 3 6-3" },
  base: { dots: ["top", "bottom", "middle"], lines: "M4 5.3v5.4M12 9.8Q11.5 12.5 5.8 12.5" },
} satisfies Record<string, { dots: Dot[]; lines: string }>;

export type Icon = keyof typeof ICONS;

export function createIcon(name: Icon): SVGElement {
  const { dots, lines } = ICONS[name];
  return createSvg(
    "svg",
    { viewBox: "0 0 16 16", class: `icon ${name}` },
    ...dots.map((dot) => createSvg("circle", { cx: DOTS[dot][0], cy: DOTS[dot][1], r: 1.8 })),
    createSvg("path", { d: lines }),
  );
}

export function iconOf({ state, isDraft }: PullRequestSummary): Icon {
  if (state === "MERGED") return "merged";
  if (state === "CLOSED") return "closed";
  return isDraft ? "draft" : "open";
}
