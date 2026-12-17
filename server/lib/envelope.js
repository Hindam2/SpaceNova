import { envelope } from '../../src/api/client.js';

/**
 * Answer with the { data, meta } envelope the screens already read.
 * `meta.kind` is provider, computed, estimated, fixture or user.
 */
export function send(res, data, meta) {
  res.json(
    envelope(data, {
      source: 'spacenova',
      sourceLabel: 'SpaceNova records',
      kind: 'user',
      ...meta,
    }),
  );
}

/**
 * The one way a route answers (server/README.md, "Route and service").
 *
 * `handle` calls one service function and returns its `{ data, meta }`. It also receives `res`, for
 * the few HTTP-only concerns a service must not see, such as session cookies.
 */
export const answer =
  (handle, { status = 200 } = {}) =>
  async (req, res) => {
    const { data, meta } = await handle(req, res);
    res.status(status);
    send(res, data, meta);
  };

/** The same for a route that hands over a file: `handle` returns `{ filename, type, text }`. */
export const download = (handle) => async (req, res) => {
  const { filename, type, text } = await handle(req, res);
  res.attachment(filename);
  if (type) res.type(type);
  res.send(text);
};
