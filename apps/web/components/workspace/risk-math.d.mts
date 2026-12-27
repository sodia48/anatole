export function measure(capital: number, mean: number, sigma: number, target: number, days: number, confidence: number, n?: number):
  { mu: number; vol: number; roy: number | null; miss: number; loss: number | null } | undefined;

export function leaders(scores: (number | null | undefined)[]): string;
