// Normal CDF, Abramowitz & Stegun 26.2.17. Maximum absolute error < 7.5e-8.
// Compute the smaller tail directly. The exact tie matters at zero volatility.
function shortfall(z) {
  if (!z) return 0.5;
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const q = Math.exp(-z*z/2) / Math.sqrt(2*Math.PI) *
    t*(0.319381530+t*(-0.356563782+t*(1.781477937+t*(-1.821255978+t*1.330274429))));
  return z > 0 ? q : 1-q;
}

// Mean and sigma are annual arithmetic fractions. The goal belongs to the
// selected horizon and is NOT annualised. Loss quantiles are signed.
export function measure(capital, mean, sigma, target, days, confidence, n = Infinity) {
  if (![capital, mean, sigma, target].every(Number.isFinite) ||
      capital <= 0 || sigma < 0 || ![1,10,63,252].includes(days) ||
      ![95,99].includes(confidence) || !(n >= (days === 252 ? 200 : days === 63 ? 126 : 60))) return;
  const mu = mean * (days/252);
  const vol = sigma * Math.sqrt(days/252);
  const roy = vol ? (mu-target)/vol : null;
  const miss = roy === null ? Number(mu < target) : shortfall(roy);
  const loss = (confidence === 95 ? 1.64485362695147 : 2.32634787404084) * vol - mu;
  if ([mu, vol, roy ?? 0, miss, loss * capital].every(Number.isFinite))
    return { mu, vol, roy, miss, loss: n >= (confidence === 95 ? 100 : 200) ? loss : null };
}

// Compare unrounded ratios, allowing only floating-point noise around the maximum.
export function leaders(scores) {
  const top = Math.max(...scores.map(x => x ?? -Infinity));
  return scores.map((x,i) => x != null && top-x <= Number.EPSILON*Math.max(1,Math.abs(top)) ? "ABCD"[i] : "")
    .filter(Boolean).join(" / ");
}
