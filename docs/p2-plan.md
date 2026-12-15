# Person 2 plan: space data pipeline and public data

The job: replace the generated orbits with real data from the providers, keep it fresh and
honest about its age, and serve everything a Guest can see. The task numbers are the ones in
the completion plan.

## How I work

- One task per commit, each with its tests, pushed once lint, tests and the build pass.
- The branch starts from `p1/accounts`, because it builds on Person 1's server kit, which is
  not merged into `main` yet.
- No test calls a provider. The adapters read responses recorded once in
  `server/modules/ingest/samples/`.
- The fixtures stay the default. A screen uses the server only when its `VITE_API_<MODULE>=http`
  is set.

## Providers

| Source | What it gives | Requests per run | Every | Notes |
| --- | --- | --- | --- | --- |
| Celestrak GP | Element sets (TLE) of eleven groups | 11 | 6 h (Platform settings) | No account. Fair use only, so never faster than its data changes. |
| Space-Track | Authoritative element sets | 1 login, 1 per 500 objects | 12 h | Off until the team has an account and has checked what the user agreement lets us show. |
| Launch Library 2 | Upcoming and past launches | 2 | 1 h (Platform settings) | Free tier: 15 requests an hour. This PC reaches only the development copy, `lldev.thespacedevs.com`; the address is data, so it can be changed without code. |
| NOAA SWPC | Kp and its forecast, solar wind, Bz, X-ray flux, F10.7, flares | 6 | 15 min (Platform settings) | No account. |
| NASA DONKI | Coronal mass ejections | 1 | 2 h | Uses `DEMO_KEY` until `NASA_API_KEY` is set. Its flare list answered 404 on 15 December 2026, so flares come from NOAA's GOES list. |
| Open-Meteo | Hourly cloud cover | 1 per place, when asked | 1 h | No account. Asked for the place the screen shows, then kept for an hour. |

SatNOGS (optional in the plan) is left out. The "Solar system ephemeris" source of the fixtures
goes, as SRS B.3 says: the Sun and the Moon are computed in the browser.

## Catalog groups

The catalog has eleven categories. Each Celestrak group feeds one of them:

| Group | Category |
| --- | --- |
| `stations` | Space station, or Crew and cargo for the vehicles that visit them |
| `resource` | Earth observation |
| `weather` | Meteorology |
| `gnss` | Navigation |
| `geo`, `iridium-NEXT` | Communications |
| `science` | Science and astronomy |
| `engineering` | Technology demonstration |
| `amateur` | Amateur radio |
| `visual` (rocket bodies only) | Rocket body |
| `cosmos-2251-debris` | Debris |

Starlink and OneWeb are left out: with them the catalog grows from about 2,000 objects to more than
10,000, and the element-set history by tens of thousands of documents a day, which a free database
cannot hold for long.

## Order

Storage comes before the scheduler, because a scheduled run needs somewhere to put its data.

| Step | Task | What I build | Done when |
| --- | --- | --- | --- |
| 1 | 1 | One adapter per provider with the same shape: `fetch`, `validate`, `normalise` | Each recorded sample becomes records in the C.3 shapes |
| 2 | 2 | A schema per provider and the TLE checksum | A corrupted sample is rejected without touching stored data |
| 3 | 4 | Objects, element-set history, provenance, cache entries | The ISS history grows run by run |
| 4 | 3 | Runs, a rate limit and retries per source, health | Health shows last success, last failure, failures in a day and latency |
| 5 | 5 | Degraded mode | Past its time to live data carries a banner; past the limit it is not served |
| 6 | 6 | The read routes the public screens need | They answer like the fixture modules |
| 7 | 7 | Data sources and catalogue administration | Each action is in the audit log |
| 8 | 8 | Indexes and the seed | Catalog search answers in under 300 ms |
| 9 | 9 | Offline tests and a guard against network calls | No test can reach a provider |
| 10 | 10 | `src/api/http` twins for catalog, tracking, launches, events, space weather and admin data | Each screen works with its variable set to `http` |

## Decisions

- **Ingestion never changes what a person decided.** An existing object keeps its name, operator,
  registry and state; only its orbit is updated. A new object takes its category from its group,
  its type from its name (`R/B`, `DEB`), and has no operator or registry until an Admin adds them.
- **Real replaces generated.** When a provider delivers an object's first real element set, the
  generated ones of that object are removed. The first good Launch Library run removes the
  fixture launches.
- **No node-cron.** Intervals are data (Platform settings and the source records). A one-minute
  tick runs every source whose next run has come, and the next run is stored, so restarting the
  server does not fetch again.
- **Degraded mode per data kind.** The age of the data is the time since its source last
  delivered. Within the time to live it is served as it is, past it with a banner, and past the
  degraded-mode limit (48 hours) it is answered as unavailable (SRS G.2).
- **No invented figures.** No provider gives one aurora probability for the whole Earth, so the
  server sends none, where the fixture made one up from Kp.
- **Lists hold what a provider delivered.** Once element sets have come in, the seeded objects no
  provider delivered are left out of lists, suggestions and facets. They still open by id, marked
  as generated, because plans and observations refer to them.
- **A public page shows nobody's records.** The object route does not return the plans and
  observations that mention the object. The signed-in person's own come from P3's routes.
- **No text index.** A MongoDB text index finds whole words, while the screens find any part of a
  name as it is typed. A search with a regular expression answers within 200 ms on 30,000 objects
  (`search-speed.test.js`), so it stays. Catalog numbers are found by how they start, through the
  index on `noradId`, and names are sorted through an index with the collation of the query.
- **The kit's catalog seed stays.** It writes the objects and element sets in the shapes
  ingestion writes, with the ids that plans and observations refer to. The first Celestrak run
  replaces what it delivers.
- **Cloud cover is fetched when asked for**, for a place rounded to a tenth of a degree, and only
  for a signed-in person, because each new place is a request to the provider.

## What I do not do

- SatNOGS and the Space-Track history class. Neither is needed by a screen.
- A second ISS sample from the provider: the history test shifts the recorded epoch instead.

## I need from others

- A Space-Track account and a NASA API key (team lead, section 06 of the completion plan).
- P4 reads element sets through `server/modules/catalog/service.js` and cloud cover through
  `server/modules/sky/service.js`, rather than the collections directly.
