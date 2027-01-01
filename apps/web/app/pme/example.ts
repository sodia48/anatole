import { demo } from "./demo";
import { type Book } from "./model";
import type { Plan, Goal, Job } from "./engine";
import { week, start, person, goal, task } from "./defaults";
export { week, person, goal, task };

const end = "2027-06-11";
export function studio(): Book {
  return {
    version: 2,
    format: "anatole-pme",
    demo: true,
    rows: [
      {
        ...demo.rows[0],
        name: "Studio Ardoise",
        goal: "growth",
        naics: "541",
        openingDate: start,
        through: "2027-09-05",
        opening: "8200",
        floor: "1000",
        resolution: "day",
        staff: "4",
      },
      { type: "partner", id: "P1", name: "Studio 08", roles: "supplier" },
      {
        type: "order",
        id: "C1",
        partner: "P1",
        sku: "MKT",
        unit: "u",
        quantity: "1",
        direction: "in",
        date: "2027-06-02",
        amount: "500",
        paid: "0",
        due: "2027-06-10",
        invoice: "MKT-500",
      },
      { type: "flow", id: "D1", memo: "D-7000", amount: "7000", date: "2027-06-09", direction: "out" },
      { type: "flow", id: "R1", memo: "R-4600", amount: "4600", date: "2027-06-14", direction: "in" },
    ],
  };
}
export function example(): Plan {
  const sales: Goal = {
    ...goal("G1"),
    title: "salesTitle",
    indicator: "salesMetric",
    owner: "Studio A",
    criteria: "salesCriteria",
    from: "2027-04-30",
    horizon: "2027-06-30",
    baseline: 10000000,
    target: 12000000,
    ceiling: 100000,
    actual: 10800000,
    measured: "2027-05-31",
    source: "V-05",
    forecast: 11400000,
    scenario: 12100000,
  };
  function demoJob(id: string, title: string, h: number, must: string[]): Job {
    return {
      ...task(id, "G1", start, end),
      title,
      effort: h * 100,
      must,
      result: "result" + id,
      contribution: "basis" + id,
      mode: "fixed",
      amount: 0,
      source: "INT-" + id,
    };
  }
  const people = [
    person("A", "Alex", ["CRM", "prospecting"], 10),
    person("S", "Sam", ["CRM", "prospecting"], 12),
    person("N", "Noor", ["prospecting"], 6),
    person("J", "Jordan", ["CRM"]),
  ];
  people[1].weeks.push(week("2027-06-14", 8));
  return {
    date: start,
    goals: [sales],
    people,
    jobs: [
      {
        ...demoJob("M1", "crmTask", 8, ["CRM"]),
        nice: ["prospecting"],
        mode: "rate",
        amount: 4500,
        source: "R-45",
        payment: end,
      },
      {
        ...demoJob("M2", "prospectTask", 6, ["prospecting"]),
        mode: "linked",
        amount: null,
        link: "C1",
        source: "",
      },
      { ...demoJob("M3", "meeting", 5, ["CRM"]), start: "2027-06-14", end: "2027-06-18", needs: ["M1"] },
      { ...demoJob("M4", "quality", 2, ["CRM", "data"]) },
      { ...demoJob("M0", "prep", 4, ["CRM"]), person: "A", status: "accepted" },
    ],
    audit: ["offer", "accept"].map((action) => ({ date: start, action, subject: "M0", actor: "A" })),
  };
}

export function permutation(): Plan {
  const p = example();
  p.people = [person("A", "Alex", ["CRM", "validation"], 8), person("S", "Sam", ["CRM"], 8)];
  p.jobs = [
    { ...p.jobs[0], nice: [] },
    {
      ...p.jobs[4],
      id: "M5",
      title: "salesValidation",
      effort: 800,
      result: "resultM5",
      contribution: "basisM5",
      must: ["validation"],
      person: "",
      status: "proposal",
    },
  ];
  p.audit = [];
  return p;
}

// This variant starts Sam with explicit prospecting only. No CRM until dual confirmation.
export function study(): Plan {
  const p = example();
  p.people[0].skills.push("qualityControl");
  p.people[1].skills = ["prospecting"];
  return p;
}
