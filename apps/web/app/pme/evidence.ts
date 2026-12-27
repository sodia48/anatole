// Only closed, bilingual evidence codes reach React or a backup. A source
// line must match end to end. Never retain names, filenames or free excerpts.
export const bytes = 32768;
export const actions = {
  manage: ["CRM", "Gestion d’un CRM", "Managed a CRM"],
  migrate: ["CRM", "Migration du pipeline CRM", "Migrated a CRM pipeline"],
  prospect: ["prospecting", "Prospection commerciale", "Sales prospecting"],
  analyse: ["data", "Analyse de données", "Data analysis"],
  quality: ["qualityControl", "Contrôle qualité", "Quality control"],
  sales: ["validation", "Validation des ventes", "Sales validation"],
  certificate: ["CRM", "Certification CRM déclarée", "CRM certification claimed"],
} as const;
export type Code = keyof typeof actions;
export type Evidence = { code: Code; from: string; to: string; months: number | null };
export type RecordCV = {
  skill: string;
  items: Evidence[];
  on: string;
  person: string;
  employee: true;
  lead: true;
};
export type Draft = { id: string; items: Evidence[] };
export type Consent = { id: string; linked: boolean; employee: string[]; lead: string[]; replace: boolean };
type Owner = { id: string; alias: string; consent: boolean };
const aliases: Record<Code, RegExp> = {
  manage: /^(?:gestion (?:d'un |du |de )?crm|j'ai géré un crm|managed (?:a )?crm|crm management)$/,
  migrate:
    /^(?:migration (?:du |d'un )?pipeline crm|migrated (?:a |the )?crm pipeline|crm pipeline migration)$/,
  prospect: /^(?:prospection commerciale|sales prospecting|prospected for clients)$/,
  analyse: /^(?:analyse de données|data analysis|analysed data)$/,
  quality: /^(?:contrôle qualité|quality control|contrôle de la qualité)$/,
  sales: /^(?:validation des ventes|sales validation|validated sales)$/,
  certificate: /^(?:certification crm(?: obtenue| déclarée)?|crm certification(?: claimed)?)$/,
};
function ensure(condition: unknown, reason = "invalid"): asserts condition {
  if (!condition) throw Error(reason);
}
const shape = (obj: object, expected: string) => Object.keys(obj).sort().join(" ") === expected;
const ym = (v: string) => /^20\d\d-(0[1-9]|1[0-2])$/.test(v);
function validateItem(i: Evidence, asOf: string) {
  ensure(shape(i, "code from months to") && typeof i.code === "string" && Object.hasOwn(actions, i.code));
  ensure(typeof i.from === "string" && typeof i.to === "string");
  if (i.from || i.to) {
    ensure(
      ym(i.from) && ym(i.to) && i.from <= i.to && i.to <= asOf.slice(0, 7) && i.months === null,
      "dates",
    );
  } else
    ensure(
      i.months === null ||
        (i.code !== "certificate" && Number.isInteger(i.months) && i.months > 0 && i.months <= 600),
    );
}
function validItems(items: Evidence[], asOf: string) {
  ensure(Array.isArray(items) && items.length > 0 && items.length <= 24);
  for (const item of items) validateItem(item, asOf);
  ensure(new Set(items.map((i) => [i.code, i.from, i.to, i.months].join("/"))).size === items.length);
}
export function checkRecords(records: RecordCV[], owner: Owner, asOf: string) {
  ensure(owner.consent && Array.isArray(records) && records.length > 0 && records.length <= 6, "consent");
  ensure(new Set(records.map((r) => r.skill)).size === records.length);
  for (const record of records) {
    ensure(shape(record, "employee items lead on person skill") && record.person === owner.id, "identity");
    ensure(record.employee === true && record.lead === true, "consent");
    ensure(
      typeof record.on === "string" &&
        /^20\d\d-\d\d-\d\d$/.test(record.on) &&
        record.on <= asOf &&
        Number.isFinite(Date.parse(record.on)) &&
        new Date(record.on).toISOString().slice(0, 10) === record.on,
      "dates",
    );
    validItems(record.items, record.on);
    ensure(
      record.items.every((i) => actions[i.code][0] === record.skill) &&
        record.items.some((i) => i.code !== "certificate"),
    );
  }
}
export function exampleText(id: string, alias: string, fr: boolean) {
  const line = fr ? "Fiche" : "Profile";
  const sample = fr
    ? [
        "2 ans de gestion d’un CRM",
        "2025-10 – 2026-05 · Migration du pipeline CRM",
        "Certification CRM obtenue",
      ]
    : ["2 years of CRM management", "2025-10 – 2026-05 · Migrated a CRM pipeline", "CRM certification"];
  return [line + " " + id + " | " + alias, ...sample].join("\n");
}
export async function readPlain(file: File) {
  ensure(file.size > 0 && file.size <= bytes, "size");
  ensure(
    /^[^\\/]+\.(?:txt)$/i.test(file.name) &&
      !/\.(?:docx?|docm|pdf|js|html?|rtf|zip|exe|xml)\./i.test(file.name) &&
      file.type === "text/plain",
    "format",
  );
  const data = new Uint8Array(await file.arrayBuffer());
  ensure(data.byteLength === file.size, "size");
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    throw Error("format");
  }
}
export function extract(text: string, owner: Owner, asOf: string): Draft {
  ensure(owner.consent, "consent");
  ensure(text.length > 0 && text.length <= bytes && new TextEncoder().encode(text).length <= bytes, "size");
  ensure(
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd\u202a-\u202e\u2066-\u2069]|%PDF-|PK\u0003|\{\\rtf/i.test(
      text,
    ),
    "format",
  );
  const lines = text
    .replace(/^\ufeff/, "")
    .split(/\r\n?|\n/)
    .map((v) => v.trim())
    .filter(Boolean);
  ensure(lines.length <= 300 && lines.every((s) => s.length <= 1200), "size");
  // A file is never linked on a name alone. The private fixture ID is mandatory.
  const id = /^(?:Fiche|Profile)\s+([A-Z][A-Z0-9-]{0,19})\s*\|\s*([^|]+)$/i.exec(lines[0] || "");
  ensure(
    id &&
      id[1] === owner.id &&
      id[2].trim() === owner.alias &&
      !lines.slice(1).some((l) => /^(?:Fiche|Profile)(?:\s|:)/i.test(l)),
    "identity",
  );
  const items: Evidence[] = [];
  for (const raw of lines.slice(1)) {
    const text = raw
      .normalize("NFC")
      .toLowerCase()
      .replace(/[’]/g, "'")
      .replace(/^[-•*]\s*/, "")
      .replace(/\.$/, "");
    const period = /^(\d{4}-\d\d)\s*(?:–|—|à|to|\-)\s*(\d{4}-\d\d)\s*[·:]\s*(.+)$/.exec(text);
    const length = /^(\d{1,3}) (ans?|mois|years?|months?) (?:de |of )(.+)$/.exec(text);
    const phrase = period?.[3] || length?.[3] || text;
    const code = (Object.keys(aliases) as Code[]).find((k) => aliases[k].test(phrase));
    if (!code) continue;
    const item = {
      code,
      from: period?.[1] ?? "",
      to: period?.[2] ?? "",
      months: length ? Number(length[1]) * (/^(an|year)/.test(length[2]) ? 12 : 1) : null,
    };
    validateItem(item, asOf);
    if (
      !items.some(
        (x) => x.code === item.code && x.from === item.from && x.to === item.to && x.months === item.months,
      )
    )
      items.push(item);
  }
  ensure(items.length && items.some((i) => i.code !== "certificate"), "empty");
  validItems(items, asOf);
  return { id: owner.id, items };
}
export function candidates(draft: Draft) {
  return Array.from(
    new Set(draft.items.filter((i) => i.code !== "certificate").map((i) => actions[i.code][0])),
  );
}
export function review(owner: Owner, asOf: string, draft: Draft, confirm: Consent, prior: RecordCV[]) {
  ensure(
    owner.consent && confirm.linked === true && owner.id === draft.id && confirm.id === owner.id,
    "identity",
  );
  validItems(draft.items, asOf);
  const choices: string[] = candidates(draft);
  const selected = new Set(confirm.employee);
  ensure(
    selected.size > 0 &&
      selected.size === confirm.employee.length &&
      selected.size === confirm.lead.length &&
      new Set(confirm.lead).size === selected.size &&
      confirm.lead.every((k) => selected.has(k) && choices.includes(k)),
    "approval",
  );
  ensure(confirm.replace === true || !prior.some((r) => selected.has(r.skill)), "replace");
  const next: RecordCV[] = [...prior.filter((r) => !selected.has(r.skill))];
  for (const skill of selected) {
    next.push({
      skill,
      person: owner.id,
      on: asOf,
      employee: true,
      lead: true,
      items: draft.items.filter((i) => actions[i.code][0] === skill),
    });
  }
  checkRecords(next, owner, asOf);
  return next;
}
