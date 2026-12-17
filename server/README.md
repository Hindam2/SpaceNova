# SpaceNova API

Express, Mongoose and MongoDB. Accounts, profile, admin accounts, settings and the
audit log are done. The other areas are added next to them, one folder each.

## Start it

```bash
cp .env.example .env     # then fill in JWT_SECRET, the file says how
docker compose up -d     # MongoDB and Mailpit
npm run seed             # demo data; replaces everything in the database
npm run server           # http://localhost:4000, restarts when a file changes
npm run dev              # http://localhost:5173, sends /api to the server
```

Mails arrive at http://localhost:8025. **Without Docker:** any MongoDB on port 27017
works, and an empty `SMTP_URL` prints the mails in the terminal.

`npm test` needs none of this. It downloads its own MongoDB the first time and starts it
in memory.

## Add a module

Make a folder in `server/modules`. `app.js` mounts every folder that has a
`routes.js`, so no shared file changes.

| File | What it does |
| --- | --- |
| `routes.js` | Reads the request and answers. Default export: a router. No database calls. |
| `service.js` | Talks to the database. Never sees `req` or `res`. |
| `schema.js` | Mongoose models and Joi schemas. |
| `seed.js` | Optional. Replaces the starter seed of your own collections (see `modules/auth/seed.js`). |
| `<name>.test.js` | Optional. Vitest and Supertest. Starts with a freshly seeded database. |

## Route and service: the one pattern

Every module is layered the same way, and every route is written the same way:

```
request → middleware (requireCapability, validate, limiter) → route → service → model
                                                              ↓
                                         answer() sends the service's { data, meta }
```

1. **A route is one line of work.** It lists its middleware, then `answer(...)` with a single
   service call. It never builds `data` or `meta` itself.
2. **A service function that a route calls returns `{ data, meta }`.** `meta` names where the
   data comes from (`sourceLabel`, and `kind` when it is not `user`). Each service keeps its
   label in one `META` constant at the top. Helpers that only other service code uses may return
   plain values.
3. **HTTP-only concerns stay in the route,** inside the `answer` callback: session cookies
   (auth, profile). A service hands the tokens over as `session`, which is never sent.
4. **Status codes** other than 200 are an option of `answer`: `answer(fn, { status: 201 })`.
5. **A file to download** goes through `download(...)`: the service returns
   `{ filename, type, text }`.
6. **Errors** are thrown as `ApiError` from the service; `app.js` turns them into
   `{ error: { status, code, message, fields } }`.

```js
// server/modules/locations/routes.js
router.use('/locations', requireCapability('observe'));

router.get(
  '/locations',
  answer((req) => service.listLocations(req.user.id)),
);

router.post(
  '/locations',
  validate(locationBody),
  answer((req) => service.createLocation(req.user.id, req.input), { status: 201 }),
);
```

```js
// server/modules/locations/service.js
const META = { sourceLabel: 'Saved observer locations' };

export async function listLocations(userId) {
  const found = await Location.find({ userId }).sort(ORDER).lean();
  return { data: found.map(toLocation), meta: META };
}
```

## Helpers

| Helper | Where | Use |
| --- | --- | --- |
| `requireCapability('research')` | `lib/auth-context.js` | 401 for a guest, 403 for the wrong role. Capabilities: `observe`, `research`, `engineering`, `admin` (`src/lib/capabilities.js`). |
| `req.user` | set for you | `{ id, role, name, email }`, or `undefined` for a guest. |
| `validate(joiSchema, 'body' or 'query')` | `lib/validate.js` | Puts the checked value on `req.input`. Malformed gets a 400, a broken rule a 422 with `fields`. |
| `answer(fn, { status })` | `lib/envelope.js` | The route handler: sends the `{ data, meta }` that `fn(req, res)` returns. |
| `download(fn)` | `lib/envelope.js` | The route handler for a file: `fn` returns `{ filename, type, text }`. |
| `throw new ApiError(message, { status, code, fields })` | `lib/errors.js` | Becomes `{ error: { status, code, message, fields } }`. |
| `paging`, `textFilter`, `findPage` | `lib/query.js` | List routes with search and pages, in the shape the tables read. |
| `getSettings()` | `lib/settings.js` | The thresholds in force. |
| `writeAudit({ actorId, action, targetRef, detail })` | `lib/audit.js` | One entry. Pass ids, never names or addresses: entries cannot be removed. |
| `sendMail({ to, subject, text, html })` | `lib/mail.js` | The templates are in `lib/mail-templates.js`, the workspace invitation too. |
| `deleteUserData(userId)` | your `service.js` | If your module keeps a person's records, export this to delete them, and add it to `PERSONAL_DATA` in `modules/profile/service.js`. |

## Good to know

- **Give every `router.use` a path.** All routers are mounted at `/api`, so a
  `router.use(requireCapability('admin'))` would also lock the modules after yours.
- **Ids are strings**, as in the demo data. Put `_id: { type: String, default: randomUUID }`
  in a schema.
- **Who am I in a test?** `.set('X-Dev-User', 'layla-haddad')`. The demo accounts are
  `layla-haddad` (Observer), `mohammed-essam` (Researcher), `nadia-petrova` (Engineer)
  and `omar-farouk` (Administrator). It works in development too, while `DEV_AUTH=true`.
- **No test sends mail.** `sendMail` is a mock there; `mailedToken(address)` returns the
  token of the newest link.
- **Locations (P3):** `SettingsContext` loads the locations once, when the page opens. With real
  accounts it has to load them again after sign-in.

## Call it from a screen

Add the call to `src/api/<module>.js` and export the module from `src/api/index.js`.

```js
// src/api/launches.js
import { queryString, request } from './request.js';

export default {
  list: (query = {}) => request('GET', `/launches${queryString(query)}`),
};
```

`request` refreshes the session on a 401 and tries once more.

## On a real host

- The front end and the API share one address, for example with `/api` sent to the API. The
  cookies are `SameSite=Lax` and the front end calls `/api`.
- Exactly one HTTPS proxy stands in front of the API. It decides which visitor address the
  rate limit counts.
- Set `NODE_ENV=production`, a new `JWT_SECRET` and a real `SMTP_URL`. The server refuses to start
  without the last two, or with `DEV_AUTH=true`.
- Give the API a database user that may only `find` and `insert` in `auditlog`. The code already
  refuses changes; this stops everything else too.
- The session cookies are `Secure`. On a development machine that means `localhost`, not the
  address of the machine in the network, and not Safari, which refuses them without HTTPS.
