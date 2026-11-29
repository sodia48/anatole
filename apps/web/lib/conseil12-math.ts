export type DebtProjection = { months: number; interest: number; remaining: number };

export function futureValue(initial: number, monthly: number, months: number, annualReturnPercent: number): number {
  if (months <= 0) return initial;
  const monthlyRate = annualReturnPercent / 100 / 12;
  if (Math.abs(monthlyRate) < 0.0000001) return initial + monthly * months;
  const factor = (1 + monthlyRate) ** months;
  return initial * factor + monthly * ((factor - 1) / monthlyRate);
}

export function debtProjection(principal: number, annualRatePercent: number, monthlyPayment: number, oneTimePayment = 0): DebtProjection | null {
  if (![principal, annualRatePercent, monthlyPayment, oneTimePayment].every(Number.isFinite) ||
      principal <= 0 || annualRatePercent < 0 || monthlyPayment <= 0 || oneTimePayment < 0) return null;
  let remaining = Math.max(0, principal - oneTimePayment);
  let interest = 0;
  const monthlyRate = annualRatePercent / 100 / 12;
  for (let months = 1; months <= 600; months += 1) {
    if (remaining <= 0) return { months: months - 1, interest, remaining: 0 };
    const accrued = remaining * monthlyRate;
    if (monthlyPayment <= accrued) return null;
    interest += accrued;
    remaining = Math.max(0, remaining + accrued - monthlyPayment);
    if (remaining <= 0) return { months, interest, remaining: 0 };
  }
  return { months: 600, interest, remaining };
}

export function projectionPoints(initial: number, monthly: number, years: number, annualReturnPercent: number): number[] {
  return Array.from({ length: years + 1 }, (_, index) => futureValue(initial, monthly, index * 12, annualReturnPercent));
}
