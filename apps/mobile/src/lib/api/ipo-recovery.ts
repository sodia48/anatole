import { completeIpoList, missingIpoSource } from "@anatole/shared/ipo";
import type { IpoSnapshot } from "./types";

export { retainUntil, retainedList } from "@anatole/shared/ipo";

export function nextIpoCheck(data?: IpoSnapshot, error = false) {
  if (error || !data || data.retained || missingIpoSource(data)) return 60_000;
  return data.prices_pending || !completeIpoList(data) ? 5_000
    : Math.max(30, data.refresh_after_seconds || 1800) * 1000;
}
