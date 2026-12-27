// The route uses one native-element factory for JSX and data-driven views.
// Keep React's intrinsic props and event types available to the TSX checker.
import { createElement } from "react";
export type { JSX } from "react";
export const node = createElement;
export { Fragment } from "react";

export function reveal(id: string) {
  const trigger = document.activeElement;
  requestAnimationFrame(() => {
    const item = document.getElementById(id);
    // Rendering may remove the trigger. Never steal a subsequent keyboard focus.
    if (document.activeElement !== trigger && document.activeElement !== document.body) return;
    const panel = item?.closest("details");
    if (panel) panel.open = true;
    item?.focus({ preventScroll: true });
    item?.scrollIntoView({ block: "start" });
  });
}

// Shared native markup. Variadic children preserve React key semantics.
import type { ReactNode } from "react";
function element(tag: string, className?: string) {
  return function render(...children: ReactNode[]) {
    return node(tag, { className }, ...children);
  };
}
export const caption = element("small");
export const paragraph = element("p");
export const bold = element("b");
export const summaryLine = element("summary");
export const inline = element("span");
export const block = element("div");
export const fieldLabel = element("label");
export const heading = element("h3");
export const subtitle = element("h4");
export const titleLine = element("h2");
export const valueText = element("strong");
export const header = element("header");
export const section = element("section");
export const moreInfo = element("details");
export const tickBox = element("label", "tick");
export const flexRow = element("div", "ex-flex");
export const grid = element("div", "grid");
export const scale = element("div", "scale");
export const toolbar = element("div", "tools");
export const exMore = element("details", "ex-more");
export const execHead = element("div", "exec-head");
export const exNumbers = element("div", "ex-numbers");
export const exPanel = element("div", "ex-panel");
export const urgentLine = element("p", "urgent");
export const cvCard = element("section", "cv-card");
export const contextRow = element("div", "context");
