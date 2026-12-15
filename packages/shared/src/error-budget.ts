import { evaluateSli, type Sli } from './slo';
export interface ErrorBudget {
  readonly status: 'insufficient_data' | 'healthy' | 'burning' | 'exhausted';
  readonly allowedBad: number;
  readonly observedBad: number;
  readonly remainingBad: number;
  readonly overrunBad: number;
  readonly consumedFraction: number | null;
  readonly shortBurnRate: number | null;
  readonly longBurnRate: number | null;
}
export function errorBudget(month: Sli, hour: Sli, fiveMinutes: Sli): ErrorBudget {
  for (const sli of [month, hour, fiveMinutes]) evaluateSli(sli.samples, sli.good, sli.target);
  if (month.target !== hour.target || month.target !== fiveMinutes.target)
    throw new Error('SLO targets differ');
  const allowedBad = month.samples * (1 - month.target),
    observedBad = month.samples - month.good;
  const burn = (sli: Sli): number | null =>
    sli.samples === 0 ? null : (sli.samples - sli.good) / (sli.samples * (1 - sli.target));
  const shortBurnRate = burn(fiveMinutes),
    longBurnRate = burn(hour);
  const enough = month.samples >= 100 && hour.samples >= 100 && fiveMinutes.samples >= 100;
  return {
    status: !enough
      ? 'insufficient_data'
      : (shortBurnRate ?? 0) >= 14.4 && (longBurnRate ?? 0) >= 14.4
        ? 'burning'
        : observedBad > allowedBad
          ? 'exhausted'
          : 'healthy',
    allowedBad,
    observedBad,
    remainingBad: Math.max(0, allowedBad - observedBad),
    overrunBad: Math.max(0, observedBad - allowedBad),
    consumedFraction: allowedBad === 0 ? null : observedBad / allowedBad,
    shortBurnRate,
    longBurnRate,
  };
}
