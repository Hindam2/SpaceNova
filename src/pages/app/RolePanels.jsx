import { Link } from 'react-router-dom';
import { Antenna, ArrowRight, FlaskConical, Globe2, ScrollText, TrendingDown } from 'lucide-react';
import { Panel, PanelBody, PanelFooter, PanelHeader } from '../../components/ui/panel.jsx';
import { Badge } from '../../components/ui/primitives.jsx';
import { InlineNote, LoadingState } from '../../components/ui/feedback.jsx';
import { SourceTag } from '../../components/data/source.jsx';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { admin, engineering, workspaces } from '../../api/index.js';
import { age, dateShort, num } from '../../lib/format.js';

const DECAY_TONE = { imminent: 'bad', decaying: 'warn', stable: 'good' };

/**
 * The panels a role adds to the dashboard (SRS 4.2.2): recent workspace activity for a
 * Researcher, ground-station bookings and decaying objects for an Engineer, and data-source
 * health and recent audit entries for an Admin.
 */
export default function RolePanels() {
  const { can } = useAuth();
  const panels = [
    can('research') && <WorkspaceActivity key="workspaces" />,
    can('engineering') && <StationBookings key="stations" />,
    can('engineering') && <DecayingObjects key="decay" />,
    can('admin') && <SourceHealth key="sources" />,
    can('admin') && <RecentAudit key="audit" />,
  ].filter(Boolean);
  if (panels.length === 0) return null;
  return <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">{panels}</div>;
}

function WorkspaceActivity() {
  const api = useApi(() => workspaces.list(), []);
  const rows = [...(api.data ?? [])]
    .sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt))
    .slice(0, 4);
  return (
    <RolePanel
      title="Recent workspace activity"
      icon={FlaskConical}
      api={api}
      to="/app/research"
      more="All workspaces"
      empty={rows.length ? null : 'No workspace yet. One keeps datasets and notes together.'}
    >
      {rows.map((w) => (
        <Item
          key={w.id}
          to={`/app/research/${w.id}`}
          title={w.name}
          detail={`Changed ${age(w.updatedAt)} · ${num(w.datasetCount)} datasets · ${num(w.noteCount)} notes`}
        />
      ))}
    </RolePanel>
  );
}

function StationBookings() {
  const api = useApi(() => engineering.stations.list(), []);
  const stations = api.data ?? [];
  const bookings = stations.reduce((n, s) => n + s.bookingCount, 0);
  const conflicts = stations.reduce((n, s) => n + s.conflictCount, 0);
  const rows = [...stations]
    .sort((a, b) => b.conflictCount - a.conflictCount || b.bookingCount - a.bookingCount)
    .slice(0, 4);
  return (
    <RolePanel
      title="Ground-station bookings"
      icon={Antenna}
      api={api}
      to="/app/engineering/stations"
      more="All stations"
      summary={`${num(bookings)} bookings at ${num(stations.length)} stations, ${
        conflicts ? `${num(conflicts)} in conflict` : 'none in conflict'
      }.`}
    >
      {rows.map((s) => (
        <Item
          key={s.id}
          to={`/app/engineering/stations/${s.id}`}
          title={s.name}
          detail={`${num(s.bookingCount)} bookings · ${s.location}`}
          badge={
            s.conflictCount > 0 && (
              <Badge tone="warn" size="sm" dot>
                {num(s.conflictCount)} in conflict
              </Badge>
            )
          }
        />
      ))}
    </RolePanel>
  );
}

function DecayingObjects() {
  const api = useApi(
    () =>
      engineering.decay({
        status: ['imminent', 'decaying'],
        sort: 'lifetimeDays',
        direction: 'asc',
        pageSize: 4,
      }),
    [],
  );
  const rows = api.data?.rows ?? [];
  return (
    <RolePanel
      title="Decaying objects"
      icon={TrendingDown}
      api={api}
      to="/app/engineering/decay"
      more="Decay watch"
      empty={rows.length ? null : 'No tracked object is decaying.'}
      note={api.data?.disclaimer}
    >
      {rows.map((r) => (
        <Item
          key={r.objectId}
          to={`/catalog/${r.objectId}`}
          title={r.name}
          detail={`Re-entry between ${dateShort(r.windowStart)} and ${dateShort(r.windowEnd)}`}
          badge={
            <Badge tone={DECAY_TONE[r.status]} size="sm" dot>
              {r.status}
            </Badge>
          }
        />
      ))}
    </RolePanel>
  );
}

function SourceHealth() {
  const api = useApi(() => admin.dataSources(), []);
  const sources = api.data?.sources ?? [];
  const nominal = sources.filter((s) => s.health === 'nominal').length;
  // The sources that need attention first.
  const rows = [...sources]
    .sort((a, b) => (a.health === 'nominal') - (b.health === 'nominal'))
    .slice(0, 4);
  return (
    <RolePanel
      title="Data-source health"
      icon={Globe2}
      api={api}
      to="/app/admin/sources"
      more="All data sources"
      summary={`${num(nominal)} of ${num(sources.length)} sources nominal.`}
    >
      {rows.map((s) => (
        <Item
          key={s.id}
          title={s.name}
          detail={`Last success ${age(s.lastSuccessAt)}`}
          badge={
            <Badge tone={s.healthTone} size="sm" dot>
              {s.healthLabel}
            </Badge>
          }
        />
      ))}
    </RolePanel>
  );
}

function RecentAudit() {
  const api = useApi(() => admin.auditLog({ pageSize: 4 }), []);
  const rows = api.data?.rows ?? [];
  return (
    <RolePanel
      title="Recent audit entries"
      icon={ScrollText}
      api={api}
      to="/app/admin/audit"
      more="Audit log"
      empty={rows.length ? null : 'Nothing has been recorded yet.'}
    >
      {rows.map((e) => (
        <Item
          key={e.id}
          title={e.label}
          detail={`${e.actorName} · ${e.target} · ${age(e.at)}`}
          badge={
            <Badge tone={e.tone} size="sm">
              {e.action}
            </Badge>
          }
        />
      ))}
    </RolePanel>
  );
}

/** A dashboard panel that lists a few records and links to the page that has them all. */
function RolePanel({ title, icon, api, to, more, summary, empty, note, children }) {
  let body;
  if (api.error) {
    body = <p className="px-4 py-6 text-center text-2xs text-ink-faint">{api.error.message}</p>;
  } else if (!api.data) {
    body = <LoadingState compact label="Loading" />;
  } else {
    body = (
      <>
        {summary && <p className="px-4 pt-3 text-2xs text-ink-dim">{summary}</p>}
        <ul className="divide-y divide-line">
          {children}
          {empty && <li className="px-4 py-6 text-center text-2xs text-ink-faint">{empty}</li>}
        </ul>
        {note && <InlineNote className="px-4 pb-3">{note}</InlineNote>}
      </>
    );
  }
  return (
    <Panel>
      <PanelHeader title={title} icon={icon} actions={api.meta && <SourceTag meta={api.meta} compact />} />
      <PanelBody padded={false}>{body}</PanelBody>
      <PanelFooter>
        <Link to={to} className="link inline-flex items-center gap-1 text-2xs">
          {more}
          <ArrowRight size={11} aria-hidden />
        </Link>
      </PanelFooter>
    </Panel>
  );
}

function Item({ to, title, detail, badge }) {
  const text = (
    <div className="min-w-0">
      <p className="truncate text-xs text-ink">{title}</p>
      <p className="truncate text-2xs text-ink-faint">{detail}</p>
    </div>
  );
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-2.5">
      {to ? (
        <Link to={to} className="min-w-0 hover:underline">
          {text}
        </Link>
      ) : (
        text
      )}
      {badge}
    </li>
  );
}
