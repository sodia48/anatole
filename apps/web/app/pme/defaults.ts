// The form constructors stay available to the client without loading the sample books.
import type { Person, Goal, Job, Week } from "./engine";

export const start = "2027-06-07";
export function week(monday: string, h: number | null = null): Week {
  return { monday, capacity: Array(5).fill(h === null ? null : h * 20), busy: Array(5).fill(0) };
}
export const person = (id: string, alias = "", skills: string[] = [], h: number | null = null): Person => ({
  id,
  alias,
  role: "",
  consent: !!alias,
  skills,
  weeks: [week(start, h)],
});
export function goal(id: string): Goal {
  return {
    id,
    title: "",
    indicator: "",
    owner: "",
    criteria: "",
    unit: "CAD",
    from: "",
    horizon: "",
    baseline: null,
    target: null,
    ceiling: null,
    actual: null,
    measured: "",
    source: "",
    forecast: null,
    scenario: null,
    requires: [],
  };
}
export function task(id: string, goal: string, from: string, to: string): Job {
  return {
    id,
    goal,
    title: "",
    start: from,
    end: to,
    effort: 0,
    must: [],
    nice: [],
    needs: [],
    result: "",
    contribution: "",
    documented: false,
    status: "proposal",
    hold: false,
    person: "",
    proof: "",
    finished: "",
    mode: "unknown",
    amount: null,
    link: "",
    payment: "",
    source: "",
  };
}
