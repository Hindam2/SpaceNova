# Person 3 plan: user, research and engineering records

The job: keep everything a person creates on the server, private to them and to the people they
invite. That covers observer locations, plans and the observation log; research workspaces with
their projects, saved queries, datasets, notes and collaborators; ground stations, bookings and
vehicle designs; and the dashboard panel of each role. The task numbers are the ones in the
completion plan.

## How I work

- One task per commit, each with its tests, pushed once lint, tests and the build pass.
- The branch starts from `p2/pipeline`. Saved queries and frozen datasets run Person 2's catalog
  search, and neither Person 1's nor Person 2's work is merged into `main` yet.
- The seed already stores my collections in the shapes of SRS Appendix C.3. A module takes its
  collection over with its own `seed.js` only where the shape has to change.
- The server answers with the fields the fixture modules give the screens, so a screen switches
  without changes. Fields the seed leaves out, such as a plan's location name, are looked up when
  the record is read.
- The fixtures stay the default. A screen uses the server only when its `VITE_API_<MODULE>=http`
  is set.

## Tasks

| # | Task | Module |
| --- | --- | --- |
| 1 | Observer locations: create, edit, delete, a default site, the 36-slot horizon mask, a 2dsphere index | `locations` |
| 2 | Observation plans with a snapshot of the thresholds. Windows come from Person 4's route | `plans` |
| 3 | Observation log: filters, paging, summary figures | `observations` |
| 4 | Workspaces, projects and notes | `workspaces` |
| 5 | Saved queries and frozen datasets, never changed again | `workspaces` |
| 6 | Uploaded datasets: columns, up to 5,000 rows, the row count and the SHA-256 digest | `workspaces` |
| 7 | Collaborators, and invitations claimed on the first visit | `workspaces` |
| 8 | Dataset export with the citation block | `workspaces` |
| 9 | Ground stations and bookings, with the overlap rule of A.9 | `stations` |
| 10 | Vehicle designs and the component library | `vehicles` |
| 11 | The handler that deletes a person's records, and an anonymised observation export | all |
| 12 | Dashboard panels by role | `dashboard` |
| 13 | Tests for access control, immutability and booking conflicts | all |
| 14 | The front-end modules switched to the server | `src/api/http` |

Every task brings its own tests. Task 13 adds the checks that run across modules.

## Access

- A record that belongs to someone else answers 404, the same as one that does not exist, so
  nobody learns what others keep.
- Locations, plans and the observation log belong to the account that made them. Any signed-in
  account has them (the `observe` capability).

## Decisions

- **Typed-in numbers.** The forms send what was typed, as text. A number that is empty, out of
  range or not a number gets its message under the field (a 422), as the fixtures did, not the
  400 that a malformed request gets.
- **Locations.** The first one a person saves is their default, and making another the default
  unsets the first. Deleting the default passes it to the next by name, and the last location
  cannot be deleted (409), as in the fixture. The list puts the default first, then the rest by
  name. Sites are GeoJSON points with a 2dsphere index, so "sites near here" is one query.
- **Plans.** A plan points at its site, so it follows corrections to the site, and a site that
  saved plans use cannot be deleted (409). The thresholds in force are copied into the plan when
  it is saved: the site's own minimum elevation, the platform's twilight threshold and
  propagation horizon, and the plan's minimum score and visible-only switch. After that a plan is
  renamed or annotated; watching something else makes a new plan. A plan spans at most the
  propagation horizon.
- **Opening a plan.** The plan page asks Person 4's `passes.plan`, whose fixture reads the
  browser's own plans. Until Person 4's route exists, task 14 lets that fixture read the plan
  through the plans module, so a plan saved on the server opens too.
- **Observation log.** An entry keeps its object's name and its site (name and coordinates) as
  they were when it was logged. Editing or deleting the site later leaves the log as it was, and
  the anonymised export of task 11 has a site for every entry. A new entry also records how old
  the newest element set was at the moment observed, which the fixture left empty and the
  accuracy study needs. The summary figures cover the whole log, whatever the filters, as in the
  fixture. An entry cannot be dated more than five minutes past the server's clock.
- **Workspaces.** They sit behind the `research` capability, as the research area does on
  screen, so an Observer or Engineer whom the seed lists as a collaborator sees nothing until an
  admin makes them a Researcher. The owner does everything. Edit access adds projects, notes and
  datasets. Read access opens and exports. A note is removed by its author or the owner, and only
  the owner deletes the workspace, with everything in it. The list puts the most recently changed
  workspace first; a new project, note or dataset counts as a change.
- **Frozen datasets.** Freezing runs the query on the server, through Person 2's catalog search,
  whatever row count the screen last saw. Only catalog queries run so far: pass and element-set
  queries are refused with a message until their server routes exist. A snapshot keeps twelve
  columns (with the epoch of each object's element set, so it can be reproduced), up to 5,000
  rows as an upload does, the count of all, a SHA-256 of the rows, and the source of the objects
  with its endpoint, last delivery and licence. The citation comes from `src/lib/citation.js`,
  which the fixture now uses too.
- **Never changed.** No route changes or deletes a dataset; a correction is a new one beside it.
  The model refuses every update, as it does for the audit log, and MongoDB refuses a dataset
  without its `sealedAt`. MongoDB cannot refuse a later change by itself: a validator sees only
  the new document. A first rule compared `sealedAt` with `$$NOW`, but MongoDB fixes `$$NOW` when
  it takes on a validator, so from a minute after seeding it refused every new dataset. The tests
  ran inside that minute; the browser check found it. Seeding seals the seeded datasets
  and puts the rule on an older database, so a database seeded with the first rule needs
  `npm run seed` again. Deleting a workspace still deletes its datasets.
- **Uploads.** The browser parses the file as before and sends the columns, up to 5,000 rows,
  the full row count, the file's size and its digest. The server refuses a file over 25 MB, more
  rows than that, a row count smaller than the rows, and rows with undeclared columns or nested
  values, each with its own message, since the upload dialog shows only the message. The digest
  is kept whole (`sha256:` and 64 hex digits), not shortened as the fixture's label was. A body
  over Person 1's 10 MB JSON limit is refused (413), which also keeps a dataset clear of
  MongoDB's 16 MB document limit. Uploads follow the same never-changed rule.
- **Collaborators.** Only the owner invites, changes access and removes people. Every
  invitation is kept by address, whether or not the address has an account, and until it is
  taken up it shows only the address, so inviting never tells whether someone is registered. It
  is mailed with `sendMail`; if the mail fails, the invitation is withdrawn. Whoever signs in with
  that address takes it up on their first request to any workspace route, which is safe because
  Person 1 signs in only confirmed addresses. An Observer or Engineer has to be made a Researcher
  first. A waiting invitation is changed or withdrawn by the id the collaborator list gives it.
- **Export.** The dataset page and the server write the CSV and JSON files with the same
  functions: `csvText` and `jsonText` in `src/lib/download.js`, and `datasetExport` beside the
  citation in `src/lib/citation.js`. The files therefore match whichever writes them. The page
  still writes them in the browser from the rows it has, and
  `GET .../datasets/:id/export?format=csv|json` gives the same file to a link or a script. A
  snapshot without rows has nothing to export (409), as the page says.
- **Ground stations.** One register for every Engineer, as the fixture shows it: any Engineer
  books, cancels and configures any station, and only a station's owner deletes it, with its
  bookings. Two seeded stations belong to admins, who have no engineering capability, so this is
  also what lets an Engineer clear the seeded conflict at Cairo. No screen books a pass yet, so
  booking is a route only. A booking keeps the account that asked for it, for task 11.
- **Conflicts.** They are worked out each time bookings are read, from the station's own
  turnaround gap and minimum elevation, and never stored. Two bookings conflict when one starts
  before the other ends plus the gap, and both are marked, so either can be cancelled (A.9 and
  E.4). A pass that never rises to the minimum elevation is `below-minimum`: it is not tasked,
  so it takes no part. The seed stores the deliberate pair as booked.
- **Vehicle designs.** Each Engineer's own, as SRS C.3 has it: another Engineer's design is not
  found. A design keeps the component id and unit count of each part, bottom first. The slot ids
  the builder gives its parts stay on the screen. The list totals and the staging analysis come
  from the same engine the screens use, worked out on every read. Saving replaces the whole
  design (`PUT`), as the builder saves it. The builder shows only an error's message, so the first
  rule a design breaks is the message. The component library is served as it is bundled, at
  `/api/vehicles/components`.
- **Deleting an account.** Each P3 module registers its own handler. A person's locations,
  plans, log and designs go. So do the workspaces they own, with everything in them, their
  memberships and notes in other workspaces, and invitations to their address. Last go the
  stations they own, with their bookings, and the bookings they asked for. A dataset they froze in
  somebody else's workspace stays: it is that workspace's sealed record, and the profile page
  says their name is shown on datasets they share. `bookings` joined P1's list of personal
  collections, so a booking left behind is logged.
- **Anonymised export.** `GET /api/admin/observations/export` is every observer's log as CSV, for
  the success model (P4). It has no ids, no site name or height, no equipment or notes, and each
  site is rounded to whole degrees. The columns are a list of what may go out, so a field added
  later stays in. An export is an administrative action, so it goes into the audit log (SRS
  4.12.5). It shows under its own key, because adding it to `AUDIT_ACTIONS` would redraw the
  seeded audit log.
- **Dashboard panels.** Each role's panels read the modules its own pages read, so they follow
  each module's switch to the server: workspaces for a Researcher, stations and the decay
  estimates for an Engineer, and data sources and the audit log for an Admin. SRS 4.2.2 names
  the audit entries as well as source health. The panels sit under the observer panels, and
  also show when no observer location is set, since Engineers and Admins often have none. The
  decay panel carries the estimate's disclaimer.
- **Rule tests.** Three files in `server/test` run in CI with the rest. The first walks every
  P3 route as a guest and as an account of each role. The second checks the edges of the
  conflict rule: a pass exactly one gap after the last is clear, a chain marks every link, and
  stations never affect each other. The third checks records that keep their moment: a frozen
  dataset when the catalogue is corrected, and a plan's thresholds when its site's change. Whose
  records a person reaches, and a dataset refusing every change, are tested in their modules.
- **Screens on the server.** Each P3 module has its twin in `src/api/http`, switched on by its
  own `VITE_API_*` flag as Persons 1 and 2 did: locations, plans, observations, workspaces and
  `engineering-stations`, which carries the stations and vehicle designs over the engineering
  fixture, so element sets and decay keep their own switch. Person 4's passes fixture reads the
  sites through the locations module, so a site kept on the server predicts passes too; with no
  site at all it answers "Save an observer location first." (409). It imports `index.js`, which
  imports it: the cycle is safe because the imports are read only once a function runs. A new
  site takes the browser's time zone, as in the fixture. The log form asks for the time in UTC
  and the browser sends it without a zone, so the server reads a zone-less time as UTC rather
  than in its own zone. A browser check ran every screen against a seeded database with
  ingestion off; it found the fault in task 5's dataset rule, fixed in its own commit.
