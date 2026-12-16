import type { Place } from "./model";
import { distanceKm } from "./geography";
import { climateFor, climateScore, HOT_DAYS_LIMIT, WARM_NIGHTS_NOTE, type ClimateData } from "./climate";
import { placeCharacter, type HardFilter, type RegionCandidate, type RegionIntake } from "./region-contract";

export type Amenities = NonNullable<RegionCandidate["amenities"]>;
export type RegionFacts = { entries: Record<string, (number | null)[]>; periurban: Record<string, boolean>; climate?: ClimateData };
const columns = ["food", "bakery", "pharmacy", "gp", "shortStay", "emergency"] as const;
export function amenitiesFor(code: string, facts: RegionFacts): Amenities | null {
  const row = facts.entries[code];
  if (!row || row.length !== columns.length || row.some(n => n === null || !Number.isFinite(n) || n < 0)) return null;
  return Object.fromEntries(columns.map((key, i) => [key, row[i]])) as Amenities;
}
export function amenityTypes(a: Amenities) { return [a.food, a.bakery, a.pharmacy].filter(n => n > 0).length; }
type Hub = { place: Place; typesPresent: number };
export function hubIndex(places: Place[], facts: RegionFacts) {
  const index = new Map<string, Hub[]>(), cell = .25;
  for (const place of places) {
    const a = amenitiesFor(place.code, facts);
    if (!a || amenityTypes(a) !== 3) continue;
    const key = `${Math.floor(place.lat / cell)},${Math.floor(place.lon / cell)}`;
    const list = index.get(key) || []; list.push({ place, typesPresent: 3 }); index.set(key, list);
  }
  return (p: Place, radius: number): RegionCandidate["hub"] => {
    const maxKm = Math.max(1, radius), latRange = maxKm / 110, lonRange = maxKm / (110 * Math.cos(p.lat * Math.PI / 180));
    let best: RegionCandidate["hub"] = null;
    for (let y = Math.floor((p.lat - latRange) / cell); y <= Math.floor((p.lat + latRange) / cell); y++) {
      for (let x = Math.floor((p.lon - lonRange) / cell); x <= Math.floor((p.lon + lonRange) / cell); x++) {
        for (const h of index.get(`${y},${x}`) || []) {
          const km = distanceKm(p, h.place);
          if (km <= maxKm && (!best || km < best.distanceKm)) best = { ...h, distanceKm: km };
        }
      }
    }
    return best;
  };
}
// Een route is nooit korter dan de hemelsbrede afstand. Met een royale bovengrens van 90 km/u kan een plaats waar
// het dichtstbijzijnde geregistreerde ziekenhuis verder weg ligt dan dat, aantoonbaar niet binnen de gewenste reistijd zitten.
export const HOSPITAL_MAX_KMH = 90;
export function hospitalRangeKm(minutes: number) { return minutes * HOSPITAL_MAX_KMH / 60; }
export type Nearest = { place: Place; distanceKm: number } | null;
// Ziekenhuisvoorziening = gemeente met geregistreerde BPE-codes D101 (ziekenhuis, korte opname) of D106 (spoedeisende hulp).
export function hospitalIndex(places: Place[], facts: RegionFacts) {
  const index = new Map<string, Place[]>(), cell = .5;
  for (const place of places) {
    const a = amenitiesFor(place.code, facts);
    if (!a || (a.shortStay <= 0 && a.emergency <= 0)) continue;
    const key = `${Math.floor(place.lat / cell)},${Math.floor(place.lon / cell)}`;
    const list = index.get(key) || []; list.push(place); index.set(key, list);
  }
  return (p: Place, maxKm: number): Nearest => {
    const latRange = maxKm / 110, lonRange = maxKm / (110 * Math.cos(p.lat * Math.PI / 180));
    let best: Nearest = null;
    for (let y = Math.floor((p.lat - latRange) / cell); y <= Math.floor((p.lat + latRange) / cell); y++) {
      for (let x = Math.floor((p.lon - lonRange) / cell); x <= Math.floor((p.lon + lonRange) / cell); x++) {
        for (const h of index.get(`${y},${x}`) || []) {
          const km = distanceKm(p, h);
          if (km <= maxKm && (!best || km < best.distanceKm)) best = { place: h, distanceKm: km };
        }
      }
    }
    return best;
  };
}
const km1 = (n: number) => n.toLocaleString("nl-NL", { maximumFractionDigits: 1 });
// undefined = ziekenhuisafstand niet berekend; null = geen ziekenhuisvoorziening binnen bereik.
export function failsHardRequirements(c: RegionCandidate, wishes: RegionIntake) {
  return wishes.hospitalPriority === "eis" && c.hospital === null;
}
export function assessRegion(p: Place, wishes: RegionIntake, facts: RegionFacts, hub: RegionCandidate["hub"], hospital?: Nearest): RegionCandidate {
  const amenities = amenitiesFor(p.code, facts), reasons: string[] = [], warnings: string[] = [], unknowns: string[] = [], matches: string[] = [];
  const periurban = facts.periurban[p.code];
  const checks: Record<string, boolean | null> = {
    urban: p.density === null ? null : p.density <= 3,
    suburban: p.density === 4 || periurban === true ? true : p.density === null || periurban === undefined ? null : false,
    rural: p.density === null ? null : p.density >= 5,
    hybrid: p.density === null || amenities === null ? null : p.density >= 5 && !!hub && hub.distanceKm <= wishes.radiusKm
  };
  const names: Record<string, string> = { urban: "Stedelijk", suburban: "Stadsrand / landelijk nabij stedelijk gebied", rural: "Landelijk", hybrid: "Rust nabij geregistreerde voorzieningen" };
  for (const preference of wishes.settlement) if (checks[preference] === true) matches.push(names[preference]);
  if (p.density !== null) reasons.push(`${placeCharacter(p)} volgens de INSEE-dichtheidsindeling.`);
  else unknowns.push("De officiële woonomgeving is niet beschikbaar voor deze gemeente.");
  if (periurban && wishes.settlement.includes("suburban")) reasons.push("INSEE classificeert deze landelijke gemeente als periurbaan; dit is geen gemeten reistijd.");
  if (hub) reasons.push(`${hub.place.name} heeft geregistreerde boodschappenwinkels, een bakker en een apotheek; ${hub.place.code === p.code ? "in deze gemeente" : `circa ${hub.distanceKm.toLocaleString("nl-NL", { maximumFractionDigits: 1 })} km tussen gemeentecentra`}.`);
  else if (wishes.settlement.includes("hybrid")) warnings.push(`Geen kern met alle drie dagelijkse voorzieningen gevonden binnen ${wishes.radiusKm} km. Dit betekent niet dat alle voorzieningen ontbreken.`);
  if (amenities) {
    if (amenities.gp > 0) reasons.push(`${amenities.gp} geregistreerde huisartspraktijklocatie${amenities.gp === 1 ? "" : "s"} in de gemeente; nieuwe patiënten en actuele beschikbaarheid niet vastgesteld.`);
    else warnings.push("Geen huisartspraktijklocatie geregistreerd in deze gemeente in BPE 2025; controleer de omgeving en actualiteit.");
  } else unknowns.push("Voorzieningengegevens voor deze gemeente zijn onbekend.");
  const range = km1(hospitalRangeKm(wishes.hospitalMinutes));
  if (hospital === undefined) unknowns.push(`${wishes.hospitalPriority === "eis" ? "Harde eis nog onbekend" : "Nog onderzoeken"}: passende ziekenhuiszorg binnen ${wishes.hospitalMinutes} minuten. Registraties zijn geen bewijs van zorgtoegang.`);
  else if (hospital) {
    reasons.push(`Dichtstbijzijnde geregistreerde ziekenhuisvoorziening: ${hospital.place.name}, ${hospital.distanceKm < .05 ? "in deze gemeente" : `circa ${km1(hospital.distanceKm)} km hemelsbreed`}. Reistijd en actuele zorgtoegang zijn niet vastgesteld.`);
    unknowns.push(`${wishes.hospitalPriority === "eis" ? "Harde eis nog onbekend" : "Nog onderzoeken"}: de werkelijke reistijd naar ziekenhuiszorg (je wens: maximaal ${wishes.hospitalMinutes} minuten). Binnen ${range} km hemelsbreed ligt wel een geregistreerde voorziening, dus dit is niet uitgesloten.`);
  } else {
    warnings.push(`Geen geregistreerde ziekenhuisvoorziening binnen ${range} km hemelsbreed. Binnen ${wishes.hospitalMinutes} minuten is dat niet haalbaar.`);
    unknowns.push("Ziekenhuisgegevens zijn alleen gebaseerd op BPE-registraties (korte opname of spoedeisende hulp); werkelijke zorgtoegang is niet vastgesteld.");
  }
  if (wishes.fibrePriority !== "niet-nodig") unknowns.push(`${wishes.fibrePriority === "eis" ? "Harde eis nog onbekend" : "Adrescontrole nodig"}: glasvezel bij de concrete woning.`);
  if (wishes.winterLife) unknowns.push("Winterlevendigheid: geregistreerde voorzieningen bewijzen geen openingstijden, activiteit of sociaal contact in de winter.");
  const climate = climateFor(p.code, facts.climate), hot2050 = climate?.hotDays[2] ?? null, nights2050 = climate?.warmNights[2] ?? null;
  const warmNights = nights2050 !== null && nights2050 >= WARM_NIGHTS_NOTE;
  if (hot2050 === null) { if (wishes.climate !== "geen") unknowns.push("Hittevoorkeur: voor deze gemeente zijn geen klimaatcijfers beschikbaar."); }
  else if (wishes.climate === "weinig" && hot2050 > HOT_DAYS_LIMIT) warnings.push(`Naar verwachting ${hot2050} zeer hete dagen per jaar in 2050, meer dan onze grens van ${HOT_DAYS_LIMIT}. Deze plaats staat daardoor lager.`);
  if (warmNights && wishes.climate !== "geen") warnings.push(`Naar verwachting ${nights2050} warme nachten per jaar in 2050. Het aantal zeer hete dagen zegt hier dus niet alles over de hitte.`);
  if (hot2050 !== null && wishes.climate !== "geen") unknowns.push("Hitte in en om het huis: ligging, isolatie en schaduw bepalen mee hoe warm een woning wordt. De cijfers gelden voor de hele gemeente.");
  unknowns.push(`Bereikbaarheid vanaf NL/BE: de gewenste ${wishes.maxTravelHours} uur is nog niet getoetst voor je vervoerswijze.`);
  unknowns.push("Overstroming, bosbrand en kleikrimp: controle op de concrete locatie of het perceel is nog nodig.");
  unknowns.push("Regionale betaalbaarheid is niet vastgesteld. Het woningbudget gaat wel mee naar de Zoekhulp.");
  warnings.push("De gemeentelijke indeling bewijst geen stilte op een specifiek terrein. Bezoek de plek op verschillende momenten.");
  // Interne volgorde, geen leefkwaliteitsscore: aantal passende woonomgevingen, nabijheid van een kern en een ziekenhuis, en rijkdom aan registraties.
  const hubBonus = hub ? 10 + Math.max(0, 10 - hub.distanceKm / Math.max(1, wishes.radiusKm) * 10) : 0;
  const hospitalBonus = hospital ? 10 * (1 - hospital.distanceKm / Math.max(1, hospitalRangeKm(wishes.hospitalMinutes))) : 0;
  const richness = amenities ? amenityTypes(amenities) * 3 + (amenities.gp > 0 ? 3 : 0) + Math.min(amenities.food, 3) * .5 : 0;
  const score = matches.length ? matches.length * 100 + hubBonus + hospitalBonus + richness + climateScore(climate, wishes.climate) : 0;
  const parts = [matches.join(" + ")];
  if (hub) parts.push(`kern met boodschappen, bakker en apotheek ${hub.place.code === p.code ? "in de gemeente zelf" : `op ${km1(hub.distanceKm)} km`}`);
  if (hospital) parts.push(`ziekenhuisvoorziening ${hospital.place.code === p.code ? "in de gemeente zelf" : `${hospital.place.name} op ${km1(hospital.distanceKm)} km hemelsbreed`}`);
  if (amenities && amenities.gp > 0) parts.push(`${amenities.gp} huisartspraktijk${amenities.gp === 1 ? "" : "en"}`);
  if (wishes.climate === "weinig" && hot2050 !== null && hot2050 <= HOT_DAYS_LIMIT && !warmNights) parts.push(`weinig zeer hete dagen (${hot2050} per jaar in 2050)`);
  const headline = matches.length ? `Past bij je keuze: ${parts.join("; ")}.` : "";
  return { place: { ...p, periurban: periurban ?? null }, radiusKm: wishes.radiusKm, reasons, warnings, unknowns, matches, score, amenities, hub, hospital, headline, climate };
}
export function hardFilters(wishes: RegionIntake, excludedByHospital: number): HardFilter[] {
  const filters: HardFilter[] = [];
  if (wishes.hospitalPriority === "eis") filters.push({ id: "hospital", label: "Harde eis: ziekenhuis", applied: true, excluded: excludedByHospital,
    text: `Toegepast. Een gemeente valt af als er geen geregistreerde ziekenhuisvoorziening (BPE: korte opname of spoedeisende hulp) binnen ${km1(hospitalRangeKm(wishes.hospitalMinutes))} km hemelsbreed ligt; dat is wat je in ${wishes.hospitalMinutes} minuten hooguit kunt halen bij ${HOSPITAL_MAX_KMH} km per uur in een rechte lijn. ${excludedByHospital.toLocaleString("nl-NL")} gemeenten met passende woonomgeving vielen hierop af. Wie blijft, haalt de eis nog niet bewezen: de echte reistijd moet je zelf controleren.` });
  if (wishes.fibrePriority === "eis") filters.push({ id: "fibre", label: "Harde eis: glasvezel", applied: false, excluded: 0,
    text: "Niet toetsbaar. Glasvezel is alleen per adres te controleren; er zijn geen betrouwbare gegevens per gemeente. Er valt daarom geen plaats op af. Elke plaats hieronder is voorlopig tot je het adres hebt gecontroleerd met de internetcheck." });
  return filters;
}
function farthestPointSpread(pool: RegionCandidate[], n: number) {
  const chosen = pool.length ? [pool[0]] : [];
  while (chosen.length < n && chosen.length < pool.length) {
    let best: RegionCandidate | null = null, bestKm = -1;
    for (const c of pool) {
      if (chosen.includes(c)) continue;
      const nearest = Math.min(...chosen.map(x => distanceKm(x.place, c.place)));
      if (nearest > bestKm) { best = c; bestKm = nearest; }
    }
    if (!best) break;
    chosen.push(best);
  }
  return chosen;
}
export function recommendRegions(places: Place[], wishes: RegionIntake, facts: RegionFacts, center?: Place) {
  // This first explorer covers mainland France and Corsica. Overseas territories need separate travel logic.
  const metropolitan = places.filter(p => p.lat > 41 && p.lat < 52 && p.lon > -6 && p.lon < 10);
  const scope = center ? metropolitan.filter(p => distanceKm(center, p) <= Math.max(1, wishes.radiusKm)) : metropolitan;
  const findHub = hubIndex(metropolitan, facts), findHospital = hospitalIndex(metropolitan, facts);
  const reach = hospitalRangeKm(wishes.hospitalMinutes);
  const assessed = scope.map(p => assessRegion(p, wishes, facts, findHub(p, wishes.radiusKm), findHospital(p, reach)));
  const matching = assessed.filter(c => c.matches.length > 0);
  const eligible = matching.filter(c => !failsHardRequirements(c, wishes));
  const excluded = matching.length - eligible.length;
  const dist = (c: RegionCandidate) => center ? distanceKm(center, c.place) : 0;
  eligible.sort((a, b) => b.score - a.score || dist(a) - dist(b) || (b.place.population ?? 0) - (a.place.population ?? 0) || a.place.code.localeCompare(b.place.code));
  let chosen: RegionCandidate[] = [];
  if (!center) {
    // Beste plaats per departement, daarna de best scorende departementen zo ver mogelijk uit elkaar.
    const seen = new Set<string>(), champions: RegionCandidate[] = [];
    for (const c of eligible) if (!seen.has(c.place.department)) { seen.add(c.place.department); champions.push(c); }
    chosen = farthestPointSpread(champions.slice(0, 40), 8)
      .map(c => ({ ...c, headline: `${c.headline} Beste score in ${c.place.department} en ver van de andere voorbeelden gekozen.` }));
  } else {
    const separation = Math.max(2, wishes.radiusKm / 6);
    for (const c of eligible.slice(0, 80)) {
      if (chosen.some(x => distanceKm(x.place, c.place) < separation)) continue;
      chosen.push(c); if (chosen.length === 8) break;
    }
  }
  return { candidates: chosen, examined: scope.length, totalEligible: eligible.length, excluded, filters: hardFilters(wishes, excluded) };
}
