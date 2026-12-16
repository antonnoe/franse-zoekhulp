"""Import Climadiag Commune indicators (Météo-France, published by Ecolab on data.gouv.fr).

The dataset and file ids come from peil/waarden.json (Peil, p.fr.markt.climadiag_commune), so the tool
always reads the source that Peil has verified. A failed check leaves the existing snapshot untouched.
"""
import csv, io, json, math, re, time, urllib.request
from datetime import datetime, timezone
from pathlib import Path

root = Path(__file__).resolve().parents[1]
target = root / "data" / "climate-data.json"
parameter = next(p for p in json.loads((root / "peil/waarden.json").read_text())["parameters"] if p["id"] == "p.fr.markt.climadiag_commune")
sources = {i["dataset"].rstrip("/").split("/")[-1]: i["bestand_gemeenten"] for i in parameter["waarde"]["machinale_gegevens"]["indicatoren"]}
indicators = [("hotDays", "nombre-annuel-de-jours-tres-chauds"), ("warmNights", "nombre-annuel-de-nuits-chaudes"), ("frostDays", "nombre-annuel-de-jours-de-gel")]
years = ["2005", "2030", "2050"]  # 2005 is the label of the 1976-2005 reference period
MAX_SHIFT, MAX_CHANGED = 10, 0.05


def get(url):
    for attempt in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "infofrankrijk-woonplan"}), timeout=180) as r:
                return r.read()
        except OSError:
            if attempt == 5:
                raise
            time.sleep(4 * (attempt + 1))


entries, published = {}, {}
for position, (key, slug) in enumerate(indicators):
    meta = json.loads(get(f"https://www.data.gouv.fr/api/1/datasets/{slug}/"))
    if not any(r["id"] == sources[slug] for r in meta["resources"]):
        raise ValueError(f"{slug}: file {sources[slug]} from Peil no longer exists; update Peil first")
    if meta["license"] not in ("fr-lo", "lov2"):
        raise ValueError(f"{slug}: licence changed to {meta['license']}")
    url = next(r["url"] for r in meta["resources"] if r["id"] == sources[slug])
    reader = csv.DictReader(io.StringIO(get(url).decode("utf-8-sig")))
    if not {"date_mesure", "geocode_commune", "valeur"}.issubset(reader.fieldnames or []):
        raise ValueError(f"{slug}: schema changed; review before import")
    seen = set()
    for row in reader:
        code, year = row["geocode_commune"], row["date_mesure"][:4]
        # Overseas thresholds differ; the explorer covers mainland France and Corsica only.
        if year not in years or code.startswith(("97", "98")):
            continue
        if not re.fullmatch(r"(?:\d{5}|2[AB]\d{3})", code) or (code, year) in seen:
            raise ValueError(f"{slug}: unexpected or duplicate row for {code} {year}")
        seen.add((code, year))
        if row["valeur"] == "":
            continue  # unknown stays unknown, never zero
        value = float(row["valeur"])
        if not math.isfinite(value) or not 0 <= value <= 366:
            raise ValueError(f"{slug}: value out of range for {code} {year}")
        entries.setdefault(code, [None] * 9)[position * 3 + years.index(year)] = int(value) if value.is_integer() else value
    published[key] = {"dataset": f"https://www.data.gouv.fr/datasets/{slug}", "file": sources[slug], "updated": meta["last_update"][:10],
                      "underReview": "EN COURS DE REVUE" in meta["description"].upper()}

complete = sum(all(v is not None for v in row) for row in entries.values())
if complete < 34000:
    raise ValueError(f"Only {complete} complete communes; snapshot kept")
ordered = {code: entries[code] for code in sorted(entries)}
old = json.loads(target.read_text()) if target.exists() else None
if old:
    shifted = sum(1 for c, row in ordered.items() if c in old["entries"] and any(a is not None and b is not None and abs(a - b) > MAX_SHIFT for a, b in zip(row, old["entries"][c])))
    if shifted > MAX_CHANGED * len(ordered):
        raise ValueError(f"{shifted} communes moved more than {MAX_SHIFT} days; review before import")
    if old["entries"] == ordered and old["indicators"] == published:
        print("No change"); raise SystemExit
body = {"source": "Météo-France, Climadiag Commune", "publisher": "Ecolab, data.gouv.fr", "licence": "Licence Ouverte 2.0", "peil": parameter["id"],
        "updated": max(p["updated"] for p in published.values()), "imported": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "unit": "dagen of nachten per jaar, mediaan van de projecties", "geography": "gemeente", "columns": [f"{k}{y}" for k, _ in indicators for y in years], "indicators": published}
text = json.dumps(body, ensure_ascii=False, indent=1)[:-2] + ',\n "entries": {\n' + ",\n".join(f'{json.dumps(c)}:{json.dumps(r, separators=(",", ":"))}' for c, r in ordered.items()) + "\n}}\n"
json.loads(text)
target.write_text(text)
print(f"{len(ordered)} communes, {complete} complete, updated {body['updated']}")
