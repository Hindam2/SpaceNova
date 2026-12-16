# Validation record: pass prediction against Skyfield (SRS A.13)

Site: Cairo (30.0444, 31.2357, 23 m). Window: 14 days from 2026-12-15T12:00:00.000Z. Minimum elevation 10 degrees.
Element sets: the Celestrak responses recorded on 15 December 2026, and STARLINK-3270 from Celestrak's Starlink group on 16 December 2026 (`elements.tle`). Iridium 144 is kept as a second constellation example.
Reference: Skyfield (SGP4 plus the JPL DE421 ephemeris for the Sun), run by `skyfield_check.py`.

Targets: AOS and LOS within 10 s, maximum elevation within 1 degree (median and 95th percentile).

| Object | Engine / Skyfield passes | AOS s (median / p95) | LOS s (median / p95) | Max elevation deg (median / p95) | Sunlit decision agrees | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| ISS (ZARYA) | 48 / 48 (48 matched) | 0.22 / 0.48 | 0.24 / 0.43 | 0.001 / 0.004 | 100% | meets the targets |
| IRIDIUM 144 | 49 / 49 (49 matched) | 0.28 / 0.49 | 0.18 / 0.42 | 0.001 / 0.003 | 100% | meets the targets |
| NOAA 20 (JPSS-1) | 51 / 52 (51 matched) | 0.21 / 0.45 | 0.19 / 0.41 | 0.001 / 0.003 | 100% | meets the targets |
| STARLINK-3270 | 48 / 48 (48 matched) | 0.17 / 0.43 | 0.24 / 0.48 | 0.001 / 0.003 | 100% | meets the targets |

Passes Skyfield found and the engine did not:

- NOAA 20 (JPSS-1), 2026-12-18T09:34:06.326553+00:00: 14 s long, highest 10.007 degrees.

These graze the minimum elevation for less than the 30 s coarse scan step (A.4), so the scan steps over them. They are of no use to an observer; a shorter step finds them at the cost of speed.

**INTELSAT 39 (IS-39)** (geostationary, 57 samples every 6 hours): elevation differs by 0.0003 / 0.0003 degrees and azimuth by 0.0004 / 0.0004 degrees (median / p95). It stands at about 41.6 degrees over the site all the time.

Finding: `findPasses` lists **no passes** for an object that never rises or sets, because a pass is only recorded when it sets. A geostationary satellite above the minimum elevation is therefore missing from the planner. The pass routes report such objects separately as `alwaysUp` (see `server/modules/passes`).

The sunlit decision is compared at closest approach. Disagreements, if any, are passes that cross the terminator within seconds of closest approach: the engine uses a conical umbra and penumbra and counts the penumbra as not sunlit, Skyfield counts a satellite as sunlit until the Sun's centre is hidden.
