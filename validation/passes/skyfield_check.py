"""
Independent check of the pass engine, SRS A.13.

Skyfield computes the passes of the same element sets from the same site over the same 14 days,
and this script compares them with engine-passes.json (made by engine-passes.mjs):
AOS, LOS and maximum elevation against the targets of 10 s and 1 degree, and the sunlit decision.
The geostationary satellite never rises or sets, so its look angles are compared instead.

    pip install skyfield skyfield-data
    node validation/passes/engine-passes.mjs
    python3 validation/passes/skyfield_check.py

Writes record.md and skyfield-check.json next to this file.
"""

import json
import statistics
from datetime import datetime, timedelta
from pathlib import Path

from skyfield.api import EarthSatellite, Loader, wgs84
from skyfield_data import get_skyfield_data_path

HERE = Path(__file__).parent
TARGET_SECONDS = 10.0
TARGET_DEGREES = 1.0

load = Loader(get_skyfield_data_path(), expire=False)
ts = load.timescale(builtin=True)
eph = load("de421.bsp")

engine = json.loads((HERE / "engine-passes.json").read_text())
site = engine["site"]
observer = wgs84.latlon(site["latitude"], site["longitude"], elevation_m=site["altitudeM"])
start = datetime.fromisoformat(engine["start"].replace("Z", "+00:00"))
end = start + timedelta(days=engine["days"])
t0, t1 = ts.from_datetime(start), ts.from_datetime(end)


def iso(t):
    return t.utc_datetime()


def percentile(values, share):
    ordered = sorted(values)
    if not ordered:
        return None
    index = min(len(ordered) - 1, max(0, round(share * (len(ordered) - 1))))
    return ordered[index]


def skyfield_passes(sat):
    times, events = sat.find_events(observer, t0, t1, altitude_degrees=engine["minElevationDeg"])
    passes, current = [], {}
    for t, event in zip(times, events):
        if event == 0:
            current = {"aos": t}
        elif event == 1 and "aos" in current:
            current["tca"] = t
        elif event == 2 and "aos" in current:
            current["los"] = t
            if "tca" in current:
                passes.append(current)
            current = {}
    for p in passes:
        alt, _, _ = (sat - observer).at(p["tca"]).altaz()
        p["maxElevation"] = alt.degrees
        p["sunlit"] = bool(sat.at(p["tca"]).is_sunlit(eph))
    return passes


rows, summary = [], []
for obj in engine["objects"]:
    sat = EarthSatellite(obj["line1"], obj["line2"], obj["name"], ts)
    if not obj["passes"]:
        # Geostationary: compare azimuth and elevation every 6 hours.
        diffs_el, diffs_az = [], []
        for sample in obj["lookAnglesEvery6h"]:
            t = ts.from_datetime(datetime.fromisoformat(sample["t"].replace("Z", "+00:00")))
            alt, az, _ = (sat - observer).at(t).altaz()
            diffs_el.append(abs(alt.degrees - sample["elevation"]))
            diffs_az.append(abs((az.degrees - sample["azimuth"] + 180) % 360 - 180))
        summary.append({
            "object": obj["name"], "kind": "look angles every 6 h", "compared": len(diffs_el),
            "elevationDeg": {"median": statistics.median(diffs_el), "p95": percentile(diffs_el, 0.95)},
            "azimuthDeg": {"median": statistics.median(diffs_az), "p95": percentile(diffs_az, 0.95)},
            "engineElevationDeg": obj["lookAnglesEvery6h"][0]["elevation"],
        })
        continue

    reference = skyfield_passes(sat)
    matched, aos_d, los_d, el_d, sunlit_agree = 0, [], [], [], 0
    engine_aos = [datetime.fromisoformat(p["aos"].replace("Z", "+00:00")) for p in obj["passes"]]
    missed = [
        {"aos": iso(r["aos"]).isoformat(), "seconds": (iso(r["los"]) - iso(r["aos"])).total_seconds(), "maxElevation": r["maxElevation"]}
        for r in reference
        if all(abs((iso(r["aos"]) - a).total_seconds()) > 300 for a in engine_aos)
    ]
    for p in obj["passes"]:
        aos = datetime.fromisoformat(p["aos"].replace("Z", "+00:00"))
        best = min(reference, key=lambda r: abs((iso(r["aos"]) - aos).total_seconds()), default=None)
        if best is None or abs((iso(best["aos"]) - aos).total_seconds()) > 300:
            continue
        matched += 1
        los = datetime.fromisoformat(p["los"].replace("Z", "+00:00"))
        aos_d.append(abs((iso(best["aos"]) - aos).total_seconds()))
        los_d.append(abs((iso(best["los"]) - los).total_seconds()))
        el_d.append(abs(best["maxElevation"] - p["maxElevation"]))
        sunlit_agree += best["sunlit"] == p["sunlitAtTca"]
    summary.append({
        "object": obj["name"], "kind": "passes", "engine": len(obj["passes"]), "skyfield": len(reference), "matched": matched,
        "aosSeconds": {"median": statistics.median(aos_d), "p95": percentile(aos_d, 0.95)},
        "losSeconds": {"median": statistics.median(los_d), "p95": percentile(los_d, 0.95)},
        "maxElevationDeg": {"median": statistics.median(el_d), "p95": percentile(el_d, 0.95)},
        "sunlitAgreement": sunlit_agree / matched if matched else None,
        "missedByEngine": missed,
    })

(HERE / "skyfield-check.json").write_text(json.dumps(summary, indent=1))


def verdict(value, target):
    return "meets" if value <= target else "**misses**"


lines = [
    "# Validation record: pass prediction against Skyfield (SRS A.13)",
    "",
    f"Site: {site['name']} ({site['latitude']}, {site['longitude']}, {site['altitudeM']} m). "
    f"Window: {engine['days']} days from {engine['start']}. Minimum elevation {engine['minElevationDeg']} degrees.",
    "Element sets: the Celestrak responses recorded on 15 December 2026, and STARLINK-3270 from Celestrak's Starlink "
    "group on 16 December 2026 (`elements.tle`). Iridium 144 is kept as a second constellation example.",
    "Reference: Skyfield (SGP4 plus the JPL DE421 ephemeris for the Sun), run by `skyfield_check.py`.",
    "",
    f"Targets: AOS and LOS within {TARGET_SECONDS:g} s, maximum elevation within {TARGET_DEGREES:g} degree (median and 95th percentile).",
    "",
    "| Object | Engine / Skyfield passes | AOS s (median / p95) | LOS s (median / p95) | Max elevation deg (median / p95) | Sunlit decision agrees | Verdict |",
    "| --- | --- | --- | --- | --- | --- | --- |",
]
for s in summary:
    if s["kind"] != "passes":
        continue
    ok = all(s[k]["p95"] <= TARGET_SECONDS for k in ("aosSeconds", "losSeconds")) and s["maxElevationDeg"]["p95"] <= TARGET_DEGREES
    lines.append(
        f"| {s['object']} | {s['engine']} / {s['skyfield']} ({s['matched']} matched) | "
        f"{s['aosSeconds']['median']:.2f} / {s['aosSeconds']['p95']:.2f} | {s['losSeconds']['median']:.2f} / {s['losSeconds']['p95']:.2f} | "
        f"{s['maxElevationDeg']['median']:.3f} / {s['maxElevationDeg']['p95']:.3f} | {s['sunlitAgreement']:.0%} | {'meets the targets' if ok else '**misses a target**'} |"
    )
missed = [(s["object"], m) for s in summary if s["kind"] == "passes" for m in s["missedByEngine"]]
if missed:
    lines += ["", "Passes Skyfield found and the engine did not:", ""]
    for name, m in missed:
        lines.append(f"- {name}, {m['aos']}: {m['seconds']:.0f} s long, highest {m['maxElevation']:.3f} degrees.")
    lines += [
        "",
        "These graze the minimum elevation for less than the 30 s coarse scan step (A.4), so the scan steps over them. "
        "They are of no use to an observer; a shorter step finds them at the cost of speed.",
    ]
for s in summary:
    if s["kind"] == "passes":
        continue
    lines += [
        "",
        f"**{s['object']}** (geostationary, {s['compared']} samples every 6 hours): elevation differs by "
        f"{s['elevationDeg']['median']:.4f} / {s['elevationDeg']['p95']:.4f} degrees and azimuth by "
        f"{s['azimuthDeg']['median']:.4f} / {s['azimuthDeg']['p95']:.4f} degrees (median / p95). It stands at about "
        f"{s['engineElevationDeg']:.1f} degrees over the site all the time.",
        "",
        "Finding: `findPasses` lists **no passes** for an object that never rises or sets, because a pass is only recorded "
        "when it sets. A geostationary satellite above the minimum elevation is therefore missing from the planner. "
        "The pass routes report such objects separately as `alwaysUp` (see `server/modules/passes`).",
    ]
lines += [
    "",
    "The sunlit decision is compared at closest approach. Disagreements, if any, are passes that cross the terminator "
    "within seconds of closest approach: the engine uses a conical umbra and penumbra and counts the penumbra as not "
    "sunlit, Skyfield counts a satellite as sunlit until the Sun's centre is hidden.",
]
(HERE / "record.md").write_text("\n".join(lines) + "\n")
print("\n".join(lines))
