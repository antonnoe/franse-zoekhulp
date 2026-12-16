import type { RegionIntake } from "./region-contract";
// Climadiag Commune (Météo-France): per indicator de referentie 1976-2005, 2030 en 2050. Dagen of nachten per jaar.
export type ClimateData = { entries: Record<string, (number | null)[]> };
export type ClimateRow = [number | null, number | null, number | null];
export type Climate = { hotDays: ClimateRow; warmNights: ClimateRow; frostDays: ClimateRow };
// Redactionele grens: 4 is de middelste waarde van alle gemeenten in 2050. Geen officiële norm.
export const HOT_DAYS_LIMIT = 4;
// Vanaf 30 warme nachten is er geen voordeel meer in de volgorde en komt er een aandachtspunt bij (vooral de kust van de Middellandse Zee).
export const WARM_NIGHTS_NOTE = 30;
const HOT_PENALTY = 50, COOL_BONUS = 10;
const ok = (n: unknown): n is number | null => n === null || (typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 366);
export function climateFor(code: string, data?: ClimateData): Climate | null {
  const row = data?.entries[code];
  if (!row || row.length !== 9 || !row.every(ok) || row.every(n => n === null)) return null;
  return { hotDays: row.slice(0, 3) as ClimateRow, warmNights: row.slice(3, 6) as ClimateRow, frostDays: row.slice(6, 9) as ClimateRow };
}
// Invloed op de volgorde; er valt nooit een plaats af op klimaat. Onbekend telt niet mee.
export function climateScore(climate: Climate | null, wish: RegionIntake["climate"]) {
  const hot = climate?.hotDays[2] ?? null, nights = climate?.warmNights[2] ?? null;
  if (wish === "geen" || hot === null) return 0;
  const cool = COOL_BONUS / 2 * (Math.max(0, 1 - hot / (2 * HOT_DAYS_LIMIT)) + (nights === null ? 0 : Math.max(0, 1 - nights / WARM_NIGHTS_NOTE)));
  return cool - (wish === "weinig" && hot > HOT_DAYS_LIMIT ? HOT_PENALTY : 0);
}
