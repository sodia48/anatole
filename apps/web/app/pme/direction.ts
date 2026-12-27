import { issue, type Plan, type Job } from "./engine";
import { day, DAY } from "./model";

// Deadlines are dates in the study, not viewer-local instants. The capacity
// selector can inspect another week without moving the study forward.
export function calendar(date: string, fr: boolean) {
  const locale = fr ? "fr-CA" : "en-CA";
  const fmt = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" });
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const exact = (d: string) => fmt.format(day(d));
  function due(d: string) {
    const days = (day(d) - day(date)) / DAY;
    if (days < 0)
      return (
        (fr ? "En retard de " : "Overdue by ") + -days + (fr ? " jour" : " day") + (days < -1 ? "s" : "")
      );
    if (days > 31) return exact(d);
    const s = relative.format(days, "day");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  const monthEnd = (months: number) => {
    const d = new Date(day(date));
    d.setUTCMonth(d.getUTCMonth() + months, 0);
    return d.toISOString().slice(0, 10);
  };
  return { due, exact, monthEnd };
}

export function agenda(p: Plan, goal?: string) {
  // A closer deadline wins. For equal dates put unresolved blockers first.
  // Equal priorities keep their original order. Never mutate the exported plan.
  return p.jobs
    .filter((j) => goal === undefined || j.goal === goal)
    .map((job) => {
      const note = issue(p, job);
      const group =
        job.status === "cancelled" ? 4 : job.status === "done" ? 3 : job.status === "active" ? 2 : 1;
      const blocked = !!note && note !== "choose" && note !== "reply";
      return { job, note, group, blocked };
    })
    .sort(
      (a, b) =>
        Number(a.group > 2) - Number(b.group > 2) ||
        a.job.end.localeCompare(b.job.end) ||
        Number(b.blocked) - Number(a.blocked) ||
        Number(!!b.note) - Number(!!a.note),
    );
}

export function nextStep(j: Job, note: string) {
  if (note === "hours" || note === "late" || note === "elapsed" || note === "outside") return "reschedule";
  if (note === "waiting" || note === "waitingGoal" || note === "pendingGate") return "prerequisite";
  if (note === "hold") return "unblock";
  if (note === "choose") return "pickOwner";
  if (note === "reply") return "getReply";
  if (note) return "checkTeam";
  return j.status === "active" ? "checkResult" : "reviewStart";
}
