import { AUDIT_ACTIONS } from '../../../src/mock/ops.js';
import { AuditEntry } from '../../lib/audit.js';
import { findPage, textFilter } from '../../lib/query.js';
import { User } from '../auth/schema.js';

/** Label and tone of each known action. A new action shows under its own key until it is added there. */
const ACTIONS = new Map(AUDIT_ACTIONS.map(([action, label, tone]) => [action, { label, tone }]));

/** One page of the log, newest first, plus every action that occurs in it. */
export async function listAudit({ q, action, ...page }) {
  const filter = {};
  if (action.length) filter.action = { $in: action };
  if (q) {
    // Entries hold ids, so a search by name, address or label first finds what it stands for.
    const people = await User.find(textFilter(q, ['name', 'email'])).distinct('_id');
    const labels = [...ACTIONS].filter(([, { label }]) =>
      label.toLowerCase().includes(q.toLowerCase()),
    );
    filter.$or = [
      ...textFilter(q, ['action', 'targetRef', 'detail']).$or,
      { actorId: { $in: people } },
      { targetRef: { $in: people } },
      { action: { $in: labels.map(([key]) => key) } },
    ];
  }

  const found = await findPage(AuditEntry.find(filter).sort({ at: -1, _id: 1 }), page);
  const ids = found.rows.flatMap((row) => [row.actorId, row.targetRef]);
  const people = new Map(
    (await User.find({ _id: { $in: ids } }, 'name email').lean()).map((user) => [user._id, user]),
  );
  const rows = found.rows.map(({ _id, actorId, action: key, targetRef, detail, at }) => ({
    id: _id,
    actorId,
    actorName: people.get(actorId)?.name ?? 'Deleted account',
    action: key,
    label: ACTIONS.get(key)?.label ?? key,
    tone: ACTIONS.get(key)?.tone ?? 'info',
    target: people.get(targetRef)?.email ?? targetRef,
    detail,
    at,
  }));
  return {
    data: { ...found, rows },
    meta: {
      source: 'auditlog',
      sourceLabel: 'Audit log (append only)',
      actions: (await AuditEntry.distinct('action')).sort(),
    },
  };
}
