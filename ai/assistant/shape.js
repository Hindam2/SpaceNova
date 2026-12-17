import { compactPass } from './tools.js';

/*
 * The shapes the tools return, shared by both adapters so the model reads the same thing from
 * fixtures and from the server.
 */

const OBJECT_FIELDS = [
  'id',
  'name',
  'noradId',
  'intlDes',
  'type',
  'categoryLabel',
  'orbitClass',
  'status',
  'operator',
  'country',
  'launchDate',
  'perigeeKm',
  'apogeeKm',
  'inclination',
  'periodMinutes',
  'standardMagnitude',
];

export function shapeObject(object) {
  const shaped = Object.fromEntries(
    OBJECT_FIELDS.filter((k) => object[k] !== undefined).map((k) => [k, object[k]]),
  );
  const freshness = object.freshness ?? object.elementSet?.freshness;
  return {
    ...shaped,
    elementSetEpoch: object.elementSet?.epoch ?? object.epoch ?? null,
    elementSetFreshness: freshness
      ? { band: freshness.band, label: freshness.label, ageHours: freshness.ageHours }
      : null,
  };
}

export const shapeSearchRow = ({ id, name, noradId, categoryLabel, orbitClass, status }) => ({
  id,
  name,
  noradId,
  categoryLabel,
  orbitClass,
  status,
});

/** The passes of a prediction, at most 12, best first in time order, and what was left out. */
export function shapePrediction({ passes = [], refused = [], alwaysUp = [], location }) {
  return {
    location: location && {
      id: location.id,
      name: location.name,
      latitude: location.latitude,
      longitude: location.longitude,
    },
    passCount: passes.length,
    passes: passes.slice(0, 12).map(compactPass),
    alwaysAboveHorizon: alwaysUp.map(({ objectId, objectName, elevation, azimuth, name }) => ({
      objectId,
      objectName: objectName ?? name,
      elevationDeg: elevation,
      azimuthDeg: azimuth,
    })),
    notPredicted: refused.map(({ objectId, objectName, reason, name }) => ({
      objectId,
      objectName: objectName ?? name,
      reason,
    })),
  };
}

/** Why a pass is or is not visible and how its quality score is made up. */
export function shapeExplanation({ pass, location }) {
  const v = pass.visibility ?? {};
  return {
    pass: compactPass(pass),
    location: location && { id: location.id, name: location.name },
    visibility: {
      visible: v.visible,
      evaluatedAt: v.evaluatedAt,
      failedClause: v.reason ?? null,
      clauses: (v.clauses ?? []).map(({ key, label, pass: ok, value, threshold }) => ({
        key,
        label,
        pass: ok,
        value,
        threshold,
      })),
    },
    score: {
      value: pass.score,
      band: pass.scoreBand,
      degraded: pass.scoreDegraded,
      terms: (pass.scoreTerms ?? []).map(
        ({ key, label, weight, value, contribution, degraded }) => ({
          key,
          label,
          weight,
          value,
          contribution,
          degraded: Boolean(degraded),
        }),
      ),
    },
  };
}

export const shapeLaunch = (l) => ({
  id: l.id,
  name: l.name,
  mission: l.mission?.name ?? l.mission,
  vehicle: l.vehicle?.name ?? l.vehicle ?? l.rocket,
  provider: l.provider?.name ?? l.provider,
  pad: l.pad?.name ?? l.pad,
  net: l.net,
  windowStart: l.windowStart,
  windowEnd: l.windowEnd,
  status: l.status?.name ?? l.status,
});

export const shapePlan = (p) => ({
  id: p.id,
  name: p.name,
  status: p.status,
  objectIds: p.objectIds,
  locationId: p.locationId,
  locationName: p.locationName ?? null,
  startsAt: p.startsAt ?? p.start ?? null,
  endsAt: p.endsAt ?? p.end ?? null,
  spanDays: p.spanDays ?? null,
  createdAt: p.createdAt,
});

export const shapeObservation = (o) => ({
  id: o.id,
  objectId: o.objectId,
  objectName: o.objectName,
  observedAt: o.observedAt,
  outcome: o.outcomeLabel ?? o.outcome,
  locationName: o.locationName,
  predictedMaxElevation: o.predictedMaxElevation ?? null,
  observedMaxElevation: o.observedMaxElevation ?? null,
  acquisitionErrorSeconds: o.acquisitionErrorSeconds ?? null,
});

/** A vehicle analysis without the per-part detail. */
export function shapeAnalysis(design, analysis, stability = null) {
  return {
    design: { id: design.id, name: design.name, notes: design.notes },
    totalDeltaVMs: analysis.totalDeltaVMs,
    grossMassKg: analysis.grossMassKg,
    payloadMassKg: analysis.payloadMassKg,
    liftoffTwr: analysis.liftoffTwr,
    flyable: analysis.flyable,
    bestTarget: analysis.best?.label ?? null,
    targets: (analysis.targets ?? []).map(({ label, deltaV, reached, marginMs }) => ({
      label,
      deltaVMs: deltaV,
      reached,
      marginMs,
    })),
    stages: (analysis.stages ?? []).map((s, i) => ({
      stage: i + 1,
      deltaVMs: s.deltaVMs,
      ispSeconds: s.ispS,
      twrAtIgnition: s.twrAtIgnition,
    })),
    stability: stability && {
      staticMarginCalibres: stability.calibers,
      stable: stability.stable,
      label: stability.label,
    },
    findings: (analysis.findings ?? []).map(({ level, message, title }) => ({
      level,
      message: message ?? title,
    })),
  };
}

/** A dataset's description, with at most `rows` rows (50 at most, plan task 7). */
export function shapeDataset({ workspace, project, dataset }, rows = 10) {
  const sample = Array.isArray(dataset.rows) ? dataset.rows.slice(0, Math.min(rows, 50)) : [];
  // The server keeps each column's name, type and empty count in `fields`; the fixtures may not.
  const columns = Array.isArray(dataset.fields)
    ? dataset.fields.map(({ name, type, nullCount }) => ({ name, type, nullCount }))
    : Array.isArray(dataset.columns)
      ? dataset.columns
      : sample[0]
        ? Object.keys(sample[0]).map((name) => ({ name }))
        : [];
  return {
    workspace: { id: workspace.id, name: workspace.name },
    project: { id: project.id, name: project.name },
    dataset: {
      id: dataset.id,
      name: dataset.name,
      rowCount: dataset.rowCount,
      columnCount: columns.length || dataset.columns || 0,
      columns,
      frozenAt: dataset.frozenAt,
      frozenBy: dataset.frozenBy,
      checksum: dataset.checksum,
      origin: dataset.origin ?? 'query',
      query: dataset.queryLabel,
      filename: dataset.filename,
      provenance: dataset.provenance,
      thresholdsUsed: dataset.thresholdsUsed,
    },
    rows: sample,
    rowsShown: sample.length,
    rowsStored: dataset.rowsStored ?? sample.length,
  };
}

const QUERY_FILTERS = {
  q: 'string',
  orbitClass: 'list',
  type: 'list',
  objectType: 'list',
  status: 'list',
  country: 'list',
  category: 'list',
  perigeeMaxKm: 'number',
  inclinationMin: 'number',
};

/** Check a proposed catalog query. It is returned for review, never saved. */
export function proposeQuery({ label, filters = {} }) {
  const kept = {};
  const ignored = [];
  for (const [key, value] of Object.entries(filters)) {
    const kind = QUERY_FILTERS[key];
    if (!kind) ignored.push(key);
    else if (kind === 'number' && Number.isFinite(Number(value))) kept[key] = Number(value);
    else if (kind === 'list')
      kept[key === 'objectType' ? 'type' : key] = [].concat(value).map(String);
    else if (kind === 'string') kept[key] = String(value);
    else ignored.push(key);
  }
  return {
    proposal: { label: String(label).slice(0, 120), queryKind: 'catalog', queryJson: kept },
    ignoredFilters: ignored,
    saved: false,
    howToSave:
      'Open your research workspace, choose the project, and save this query from the Queries tab.',
  };
}

/** An element-set history without the raw element lines, which the model does not need. */
export function shapeHistory(data) {
  return {
    ...data,
    sets: (data.sets ?? []).slice(0, 15).map(({ line1, line2, tle, ...set }) => set),
  };
}
