# Recorded provider responses

The tests feed these files to the adapters through `sampleGet()` in `index.js`, so no test calls a
provider. Each is a real response, cut down to a few entries so it stays small and readable,
except the Space-Track one.

| Folder | Request | Recorded |
| --- | --- | --- |
| `celestrak/` | `celestrak.org/NORAD/elements/gp.php?GROUP=<group>&FORMAT=tle` for each of the eleven groups. Three objects each, more where a catalog object is in the group; the whole `stations` group; two rocket bodies and two other objects of `visual`. | 15 December 2026 |
| `launch-library/` | `lldev.thespacedevs.com/2.3.0/launches/upcoming/` and `/previous/`, `mode=normal`. Two launches each. | 15 December 2026 |
| `noaa-swpc/` | The planetary K index forecast, the solar wind speed and magnetic field summaries, the 10.7 cm flux summary, the last six X-ray readings and the last three flares of the week. | 15 December 2026 |
| `nasa-donki/` | `api.nasa.gov/DONKI/CME` for the week before. The last two ejections. | 15 December 2026 |
| `open-meteo/` | `api.open-meteo.com/v1/forecast?latitude=30.0&longitude=31.2&hourly=cloud_cover&forecast_days=7`. Whole. | 15 December 2026 |
| `space-track/` | **Constructed, not recorded**: the team has no Space-Track account yet. The documented `class/gp` JSON fields with the ISS and Hubble element sets of the Celestrak sample. | 15 December 2026 |

Launch Library's production address could not be reached from the machine that recorded these,
so they come from its development copy, which has the same format.
