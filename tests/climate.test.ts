import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { newPlan, planSchema, type Place } from "../lib/model";
import { assessRegion, recommendRegions, type RegionFacts } from "../lib/region-engine";
import { areaFromCandidate, candidateSchema, regionIntake } from "../lib/region-contract";
import { climateFor, climateScore, HOT_DAYS_LIMIT } from "../lib/climate";
import climate from "../data/climate-data.json";
import regions from "../data/region-data.json";
const peil = JSON.parse(readFileSync(new URL("../peil/waarden.json", import.meta.url), "utf8"));
const cool: Place = { code: "01001", name: "Koel", postcode: "01000", department: "Ain", lon: 5, lat: 46, population: 800, density: 6, densityLabel: null };
const hot: Place = { ...cool, code: "01002", name: "Heet", lat: 46.1 }, blank: Place = { ...cool, code: "01003", name: "Leeg", lat: 46.2 };
const facts: RegionFacts = { entries: { "01001": [1, 1, 1, 1, 0, 0], "01002": [3, 1, 1, 1, 0, 0], "01003": [1, 1, 1, 1, 0, 0] }, periurban: {},
  climate: { entries: { "01001": [0, 0, 1, 0, 1, 3, 28, 18, 15], "01002": [2, 5, 9, 3, 9, 14, 37, 24, 21] } } };
const wish = (c: "geen" | "matig" | "weinig") => ({ ...regionIntake(newPlan().wishes), settlement: ["rural" as const], climate: c });
test("the tool's climate copy comes from the files that Peil has verified", () => {
  const p = peil.parameters.find((x: { id: string }) => x.id === climate.peil);
  const known = new Map(p.waarde.machinale_gegevens.indicatoren.map((i: { dataset: string; bestand_gemeenten: string }) => [i.dataset, i.bestand_gemeenten]));
  assert.equal(p.status, "vastgesteld");
  for (const i of Object.values(climate.indicators)) assert.equal(known.get(i.dataset), i.file);
});
test("the snapshot covers every mainland commune of the tool and keeps the measured reference values", () => {
  const entries = climate.entries as Record<string, (number | null)[]>;
  const mainland = Object.keys(regions.entries).filter(c => !c.startsWith("97"));
  assert.deepEqual(mainland.filter(c => !climateFor(c, { entries })), []);
  assert.ok(Object.keys(entries).every(c => !c.startsWith("97") && !c.startsWith("98")));
  assert.deepEqual(climate.columns, ["hotDays2005", "hotDays2030", "hotDays2050", "warmNights2005", "warmNights2030", "warmNights2050", "frostDays2005", "frostDays2030", "frostDays2050"]);
  const sorted = Object.values(entries).map(r => r[2]!).sort((a, b) => a - b);
  assert.equal(sorted[Math.floor(sorted.length / 2)], HOT_DAYS_LIMIT, "de grens in de uitleg is de middelste waarde");
});
test("without a heat preference the climate is shown but never changes the order", () => {
  const withData = recommendRegions([cool, hot, blank], wish("geen"), facts), without = recommendRegions([cool, hot, blank], wish("geen"), { ...facts, climate: undefined });
  assert.deepEqual(withData.candidates.map(c => [c.place.code, c.score]), without.candidates.map(c => [c.place.code, c.score]));
  assert.deepEqual(assessRegion(cool, wish("geen"), facts, null).climate?.hotDays, [0, 0, 1]);
});
test("a heat preference moves hot places down with a reason, but drops none", () => {
  const order = (c: "geen" | "matig" | "weinig") => { const r = recommendRegions([cool, hot], wish(c), facts, cool); assert.equal(r.totalEligible, 2); return r; };
  const normal = assessRegion(hot, wish("geen"), facts, null).score, low = assessRegion(hot, wish("weinig"), facts, null);
  assert.ok(normal - low.score > 35 && low.score > 0); assert.ok(low.warnings.some(t => t.includes("9 zeer hete dagen")));
  assert.equal(order("weinig").candidates[0].place.code, "01001"); assert.equal(order("weinig").excluded, 0);
  assert.ok(!assessRegion(hot, wish("matig"), facts, null).warnings.some(t => t.includes("zeer hete dagen")));
  assert.ok(climateScore(climateFor("01001", facts.climate), "matig") > climateScore(climateFor("01002", facts.climate), "matig"));
  assert.ok(climateScore(climateFor("01001", facts.climate), "matig") <= 10);
});
test("few hot days but many warm nights is not presented as cool", () => {
  const nice = { ...cool, code: "06088" }, data: RegionFacts = { ...facts, climate: { entries: { "06088": [0, 1, 2, 55, 83, 95, 1, 0, 0] } } };
  const c = assessRegion(nice, wish("weinig"), data, null);
  assert.ok(c.warnings.some(t => t.includes("95 warme nachten"))); assert.ok(!c.headline?.includes("weinig zeer hete dagen"));
});
test("missing or damaged climate values are unknown, never zero or a bonus", () => {
  const c = assessRegion(blank, wish("weinig"), facts, null);
  assert.equal(c.climate, null); assert.ok(c.unknowns.some(t => t.includes("geen klimaatcijfers"))); assert.equal(climateScore(null, "weinig"), 0);
  assert.equal(climateFor("x", { entries: { x: [1, 2] } }), null); assert.equal(climateFor("x", { entries: { x: Array(9).fill(null) } }), null);
});
test("a candidate with climate survives the response contract and fits in a saved plan", () => {
  const c = candidateSchema.parse(assessRegion({ ...hot, code: "01002" }, wish("weinig"), facts, null));
  const area = areaFromCandidate(c, "profiel", "BPE 2025: 2026-07-09; dichtheid: 2026-05-15; klimaat: 2026-11-17");
  assert.equal(planSchema.parse({ ...newPlan(), searchAreas: [area] }).searchAreas.length, 1);
});
test("a new plan starts without a heat preference, so nobody loses the south unasked", () => {
  assert.equal(newPlan().wishes.climate, "geen");
});
