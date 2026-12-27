// The route uses one native-element factory for JSX and data-driven views.
// Keep React's intrinsic props and event types available to the TSX checker.
import { createElement } from "react";
export type { JSX } from "react";
export const node = createElement;
export { Fragment } from "react";
