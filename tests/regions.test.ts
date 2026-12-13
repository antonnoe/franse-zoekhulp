import { test } from "node:test";
import assert from "node:assert/strict";
import { newPlan, planSchema, type Place } from "../lib/model";
import { assessRegion, hubIndex, recommendRegions, type RegionFacts } from "../lib/region-engine";
import { regionIntake, regionProfileKey, areaFromCandidate } from "../lib/region-contract";
import { portalLinks, frenchBrief } from "../lib/portals";
import { distanceKm } from "../lib/geography";
import regionFixtures from "./region-portal-fixtures.json";
const village: Place = { code: "01001", name: "Testdorp", postcode: "01000", department: "Ain", lon: 5, lat: 46, population: 800, density: 6, densityLabel: "Rural à habitat dispersé" };
const hub: Place = { ...village, code: "01002", name: "Voorzieningenkern", lat: 46.05, density: 3 };
const facts: RegionFacts = { entries: { "01001": [0, 0, 0, 0, 0, 0], "01002": [2, 1, 1, 2, 1, 1] }, periurban: { "01001": true, "01002": false } };
test("hybrid preference requires an actual rural commune and a source-backed amenities hub", () => {
  const wishes = regionIntake(newPlan().wishes), nearest = hubIndex([village, hub], facts)(village, 20);
  const candidate = assessRegion(village, wishes, facts, nearest);
  assert.ok(candidate.matches.length > 0); assert.equal(candidate.hub?.place.code, "01002");
  assert.equal(assessRegion(hub, wishes, facts, nearest).matches.length, 0);
  assert.equal(assessRegion(village, wishes, facts, null).matches.length, 0);
});
test("unknown hard care and fibre requirements never become verified matches", () => {
  const wishes = { ...regionIntake(newPlan().wishes), hospitalPriority: "eis" as const, fibrePriority: "eis" as const };
  const c = assessRegion(village, wishes, facts, hubIndex([village, hub], facts)(village, 20));
  assert.ok(c.unknowns.filter(t => t.includes("Harde eis nog onbekend")).length === 2);
  assert.ok(c.matches.every(t => !/ziekenhuis|glasvezel/i.test(t)));
});
test("winter opening and medical availability cannot be inferred from facility counts", () => {
  const c = assessRegion(hub, { ...regionIntake(newPlan().wishes), settlement: ["urban"] }, facts, null);
  assert.ok(c.unknowns.some(t => t.includes("Winterlevendigheid")));
  assert.ok(c.reasons.some(t => t.includes("nieuwe patiënten") && t.includes("niet vastgesteld")));
});
test("a zero radius cannot pass through rounding a nearby hub down to zero", () => {
  const close = { ...hub, lat: village.lat + .0001 };
  const nearest = hubIndex([village, close], facts)(village, 0);
  assert.ok(nearest && nearest.distanceKm > 0);
  assert.equal(assessRegion(village, { ...regionIntake(newPlan().wishes), radiusKm: 0 }, facts, nearest).matches.length, 0);
});
test("local exploration does not silently recommend places outside the chosen radius", () => {
  const distant = { ...village, code: "01003", lat: 49 };
  const localFacts = { ...facts, entries: { ...facts.entries, "01003": [1, 1, 1, 1, 0, 0] } };
  const result = recommendRegions([village, hub, distant], { ...regionIntake(newPlan().wishes), settlement: ["rural"] }, localFacts, village);
  assert.ok(result.candidates.every(c => c.place.code !== "01003")); assert.equal(result.examined, 2);
});
test("selected areas carry the real centre, radius, reasons and unknowns into the saved plan", () => {
  const w = regionIntake(newPlan().wishes), c = assessRegion(village, w, facts, hubIndex([village, hub], facts)(village, 20));
  const area = areaFromCandidate(c, regionProfileKey(w), "INSEE 2025");
  const p = planSchema.parse({ ...newPlan(), searchAreas: [area] });
  assert.equal(p.searchAreas[0].center.code, village.code); assert.equal(p.searchAreas[0].radiusKm, 20); assert.deepEqual(p.searchAreas[0].unknowns, c.unknowns);
  const legacy = newPlan(); const { searchAreas, ...old } = legacy;
  assert.deepEqual(planSchema.parse(old).searchAreas, []);
});
test("Leboncoin area links carry radius separately from locality metadata", () => {
  const w = newPlan().wishes, c = assessRegion(village, regionIntake(w), facts, null), area = areaFromCandidate(c, "test", "test");
  const links = portalLinks(village, w, area), lbc = links.find(l => l.id === "leboncoin")!;
  assert.equal(new URL(lbc.url).searchParams.get("locations"), "Testdorp_01000__46_5_5000_20000"); assert.equal(lbc.radiusPrepared, true);
  const unsupportedRadius = portalLinks(village, w, { ...area, radiusKm: 37 }).find(l => l.id === "leboncoin")!;
  assert.equal(unsupportedRadius.radiusPrepared, false); assert.ok(unsupportedRadius.note.includes("37 km"));
  assert.equal(links.find(l => l.id === "bienici")!.radiusPrepared, false);
  assert.ok(frenchBrief(village, w, { ...area, radiusKm: 37 }).includes("37 km"));
});
test("missing facility coverage is unknown, not a fabricated zero", () => {
  const c = assessRegion({ ...village, code: "01099" }, { ...regionIntake(newPlan().wishes), settlement: ["rural"] }, facts, null);
  assert.equal(c.amenities, null); assert.ok(c.unknowns.some(t => t.includes("Voorzieningengegevens")));
});
test("the new area handoff reproduces the independently browser-verified Tours links", () => {
  const tours = { ...hub, ...regionFixtures.place, department: "Indre-et-Loire" };
  const w = newPlan().wishes, candidate = assessRegion(tours, regionIntake(w), facts, null);
  const area = areaFromCandidate(candidate, "test", "2026-10-13");
  for (const f of regionFixtures.fixtures) assert.equal(portalLinks(tours, w, area).find(l => l.id === f.id)?.url, f.url);
});
const clinic: Place = { ...village, code: "01010", name: "Ziekenhuisstad", lat: 46.1, density: 3 };
const remote: Place = { ...village, code: "01020", name: "Ver weg", lat: 47.5, density: 6 };
const hardFacts: RegionFacts = { entries: { ...facts.entries, "01010": [2, 1, 1, 2, 1, 1], "01020": [1, 1, 1, 1, 0, 0] }, periurban: {} };
test("a hard hospital requirement drops places without a registered hospital in reach, and says so", () => {
  const rural = { ...regionIntake(newPlan().wishes), settlement: ["rural" as const], hospitalMinutes: 30, hospitalPriority: "eis" as const, fibrePriority: "eis" as const };
  const result = recommendRegions([village, clinic, remote], rural, hardFacts);
  const codes = result.candidates.map(c => c.place.code);
  assert.ok(!codes.includes("01020"), "plaats zonder ziekenhuis binnen bereik valt af"); assert.ok(codes.includes("01001"));
  assert.equal(result.excluded, 1);
  const hospitalFilter = result.filters.find(f => f.id === "hospital")!;
  assert.ok(hospitalFilter.applied && hospitalFilter.excluded === 1);
  const fibre = result.filters.find(f => f.id === "fibre")!;
  assert.equal(fibre.applied, false); assert.ok(fibre.text.includes("Niet toetsbaar"));
  const soft = recommendRegions([village, clinic, remote], { ...rural, hospitalPriority: "voorkeur", fibrePriority: "voorkeur" }, hardFacts);
  assert.ok(soft.candidates.some(c => c.place.code === "01020")); assert.equal(soft.excluded, 0); assert.equal(soft.filters.length, 0);
});
test("national examples are the best places per department and geographically spread, not alphabetical", () => {
  const places: Place[] = [], entries: Record<string, number[]> = {};
  const spots = [[43, 1], [43, 5], [45, 0], [45, 4], [47, 2], [47, 6], [49, 0], [49, 4], [50, 3], [44, 3]];
  spots.forEach(([lat, lon], i) => ["A", "B", "C"].forEach((letter, j) => {
    const code = String(10000 + i * 10 + j).padStart(5, "0");
    places.push({ ...village, code, name: `${letter}plaats${i}`, department: `Dep${i}`, lat: lat + j * .01, lon: lon + j * .01, density: 6 });
    entries[code] = [1, 1, 1, 1, 0, 0];
  }));
  const natFacts: RegionFacts = { entries, periurban: {} };
  const result = recommendRegions(places, { ...regionIntake(newPlan().wishes), settlement: ["rural"] }, natFacts);
  assert.equal(result.candidates.length, 8);
  assert.equal(new Set(result.candidates.map(c => c.place.department)).size, 8);
  const c = result.candidates;
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) assert.ok(distanceKm(c[i].place, c[j].place) > 60);
  assert.ok(c.every(x => x.headline && x.headline.includes("Past bij je keuze")));
});
