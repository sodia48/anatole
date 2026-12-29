// A target is a draft only after an input event, never just on focus or blur.
// Keep mixed raw/edited totals unchanged. The view applies its existing tolerance.
type Position = { id: string; value: number | null; account?: string; quantity: number };

export function portfolioTargets(root: HTMLElement, lang: string, signal: AbortSignal) {
  const fmt = new Intl.NumberFormat(lang + "-CA", { maximumFractionDigits: 2 });
  const edits = new Map<string, string>();
  let signature = "";
  const weights = new Map<string, number | null>();
  let ids: string[] = [];
  root.addEventListener("input", event => {
    const field = event.target as HTMLInputElement;
    if (field.name?.startsWith("target")) {
      const id = ids[Number(field.name.slice(6))];
      if (id == null) return;
      edits.set(id, field.value);
    } else if (field.name !== "new" && field.name !== "shock") return;
    root.querySelector("output")?.replaceChildren();
  }, { signal });
  function display(n: number | null) {
    if (n == null || !Number.isFinite(n)) return "—";
    if (n && Math.abs(n) < 0.005) return (n < 0 ? "−" : "") + "<" + fmt.format(.01);
    return fmt.format(n || 0);
  }
  return {
    reset: () => edits.clear(),
    update(rows: Position[], total: number, scope: string) {
      // Total is derived from these rows. Its last bit can change with summation order.
      const next = JSON.stringify([scope, rows.map(r => JSON.stringify([r.id,r.account,r.quantity,r.value])).sort()]);
      if (signature !== next) edits.clear();
      signature = next;
      weights.clear();
      for (const row of rows) {
        const prev = weights.get(row.id);
        weights.set(row.id, prev === null || row.value == null ? null : (prev ?? 0) + row.value);
      }
      ids = [...weights.keys()];
      for (const [key, amount] of weights) weights.set(key, total > 0 && amount != null ? 100 * amount / total : null);
    },
    text(id: string) {
      return edits.get(id) ?? display(weights.get(id) ?? null);
    },
    read(id: string) {
      const value = edits.get(id);
      if (value == null) return weights.get(id) ?? null;
      return /^(?:\d{1,3}(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(value) ? Number(value.replace(",", ".")) : null;
    },
  };
}
