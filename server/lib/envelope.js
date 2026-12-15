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

/** A handler that answers with the { data, meta } a read returns, for data whose meta depends on it. */
export const answer = (read) => async (req, res) => {
  const { data, meta } = await read(req);
  send(res, data, meta);
};
