import { createHash, randomUUID } from 'node:crypto';
import { citationFor, datasetExport } from '../../../src/lib/citation.js';
import { ROW_LIMIT } from '../../../src/lib/parse-table.js';
import { slug } from '../../../src/lib/random.js';
import { config } from '../../lib/config.js';
import { ApiError } from '../../lib/errors.js';
import { sendMail } from '../../lib/mail.js';
import { invitationMail } from '../../lib/mail-templates.js';
import { getSettings } from '../../lib/settings.js';
import { User } from '../auth/schema.js';
import { objectsQuery } from '../catalog/schema.js';
import { listObjects } from '../catalog/service.js';
import { DataSource } from '../ingest/schema.js';
import {
  Collaborator,
  Dataset,
  Invitation,
  Note,
  Project,
  SavedQuery,
  Workspace,
} from './schema.js';

const META = { sourceLabel: 'Research workspaces' };

const newId = (name, fallback) => `${slug(name) || fallback}-${randomUUID().slice(0, 8)}`;
const notFound = (what) => new ApiError(`${what} not found.`, { status: 404, code: 'not_found' });
const forbidden = (message) => new ApiError(message, { status: 403, code: 'forbidden' });
const tally = (keys) =>
  keys.reduce((counts, key) => counts.set(key, (counts.get(key) ?? 0) + 1), new Map());

/** Names and addresses of accounts, by id. */
async function people(ids) {
  const users = await User.find({ _id: { $in: [...new Set(ids)] } }, { name: 1, email: 1 }).lean();
  return new Map(users.map(({ _id, name, email }) => [_id, { name, email }]));
}

/**
 * The workspace and what the person may do in it: owner, edit or read. To anyone else it does
 * not exist, so nobody learns what others keep.
 */
export async function membership(userId, workspaceId) {
  const [workspace, member] = await Promise.all([
    Workspace.findById(workspaceId).lean(),
    Collaborator.findOne({ workspaceId, userId }).lean(),
  ]);
  if (workspace && workspace.ownerId === userId) return { workspace, access: 'owner' };
  if (!workspace || !member) throw notFound('Workspace');
  return { workspace, access: member.access };
}

export function mayEdit(access) {
  if (access === 'read') throw forbidden('You have read access to this workspace.');
}

function ownerOnly(access) {
  if (access !== 'owner') throw forbidden('Only the owner of the workspace can do that.');
}

export async function findProject(workspaceId, projectId) {
  const project = await Project.findOne({ _id: projectId, workspaceId }).lean();
  if (!project) throw notFound('Project');
  return project;
}

/** Mark the workspace, and the project, as changed now. */
export async function touch(workspaceId, projectId) {
  const updatedAt = new Date();
  await Promise.all([
    Workspace.updateOne({ _id: workspaceId }, { $set: { updatedAt } }),
    projectId && Project.updateOne({ _id: projectId }, { $set: { updatedAt } }),
  ]);
}

/* The records in the shapes src/api/workspaces.js gives the screens. */

export const toDataset = ({ _id, projectId, createdAt, sealedAt, ...dataset }) => ({
  id: _id,
  ...dataset,
  frozenAt: createdAt,
});

const toQuery = ({ _id, projectId, name, definition, createdAt, ...query }) => ({
  id: _id,
  label: name,
  kind: definition.kind,
  json: definition.json,
  ...query,
});

const toNote = ({ _id, projectId, authorId, datasetRef, ...note }, names) => ({
  id: _id,
  ...note,
  authorName: names.get(authorId)?.name ?? null,
  datasetId: datasetRef ?? null,
});

/** Projects with their datasets (without the rows), notes and saved queries. */
async function withContents(projects) {
  const ids = projects.map(({ _id }) => _id);
  const [datasets, notes, queries] = await Promise.all([
    Dataset.find({ projectId: { $in: ids } }, { rows: 0 })
      .sort({ createdAt: -1 })
      .lean(),
    Note.find({ projectId: { $in: ids } })
      .sort({ createdAt: -1 })
      .lean(),
    SavedQuery.find({ projectId: { $in: ids } })
      .sort({ createdAt: 1, _id: 1 })
      .lean(),
  ]);
  const names = await people(notes.map(({ authorId }) => authorId));
  const of = (rows, projectId) => rows.filter((row) => row.projectId === projectId);
  return projects.map(({ _id, ...project }) => ({
    id: _id,
    ...project,
    datasets: of(datasets, _id).map(toDataset),
    notes: of(notes, _id).map((note) => toNote(note, names)),
    savedQueries: of(queries, _id).map(toQuery),
  }));
}

/**
 * An invitation not yet taken up, as a collaborator row. Until then it shows only the address,
 * so inviting someone never tells whether the address has an account.
 */
const toInvitation = ({ _id, email, access, invitedAt }) => ({
  userId: _id,
  name: email.split('@')[0],
  email,
  access,
  invitedAt,
  acceptedAt: null,
});

/** The people in a workspace, then the invitations still waiting. */
async function collaboratorsOf(workspaceId) {
  const [members, invitations] = await Promise.all([
    Collaborator.find({ workspaceId }).sort({ invitedAt: 1 }).lean(),
    Invitation.find({ workspaceId }).sort({ invitedAt: 1 }).lean(),
  ]);
  const names = await people(members.map(({ userId }) => userId));
  return [
    ...members.map(({ userId, access, invitedAt, acceptedAt }) => ({
      userId,
      ...names.get(userId),
      access,
      invitedAt,
      acceptedAt: acceptedAt ?? null,
    })),
    ...invitations.map(toInvitation),
  ];
}

const toWorkspace = ({ _id, ...workspace }, names) => ({
  id: _id,
  ...workspace,
  ownerName: names.get(workspace.ownerId)?.name ?? null,
});

export async function listWorkspaces(userId) {
  const memberships = await Collaborator.find({ userId }).lean();
  const access = new Map(memberships.map((member) => [member.workspaceId, member.access]));
  const workspaces = await Workspace.find({
    $or: [{ ownerId: userId }, { _id: { $in: [...access.keys()] } }],
  })
    .sort({ updatedAt: -1 })
    .lean();

  const ids = workspaces.map(({ _id }) => _id);
  const projects = await Project.find({ workspaceId: { $in: ids } }, { workspaceId: 1 }).lean();
  const home = new Map(projects.map(({ _id, workspaceId }) => [_id, workspaceId]));
  const inProjects = { projectId: { $in: [...home.keys()] } };
  const inWorkspaces = { workspaceId: { $in: ids } };
  const [datasets, notes, members, invitations, names] = await Promise.all([
    Dataset.find(inProjects, { projectId: 1 }).lean(),
    Note.find(inProjects, { projectId: 1 }).lean(),
    Collaborator.find(inWorkspaces, { workspaceId: 1 }).lean(),
    Invitation.find(inWorkspaces, { workspaceId: 1 }).lean(),
    people(workspaces.map(({ ownerId }) => ownerId)),
  ]);
  const counts = {
    projectCount: tally(projects.map(({ workspaceId }) => workspaceId)),
    datasetCount: tally(datasets.map(({ projectId }) => home.get(projectId))),
    noteCount: tally(notes.map(({ projectId }) => home.get(projectId))),
    collaboratorCount: tally([...members, ...invitations].map(({ workspaceId }) => workspaceId)),
  };

  return {
    data: workspaces.map((workspace) => ({
      ...toWorkspace(workspace, names),
      access: workspace.ownerId === userId ? 'owner' : access.get(workspace._id),
      ...Object.fromEntries(
        Object.entries(counts).map(([name, count]) => [name, count.get(workspace._id) ?? 0]),
      ),
    })),
    meta: META,
  };
}

export async function getWorkspace(userId, workspaceId) {
  const { workspace, access } = await membership(userId, workspaceId);
  const projects = await Project.find({ workspaceId }).sort({ createdAt: 1 }).lean();
  const [full, collaborators, names] = await Promise.all([
    withContents(projects),
    collaboratorsOf(workspaceId),
    people([workspace.ownerId]),
  ]);
  const sum = (list) => full.reduce((total, project) => total + project[list].length, 0);
  return {
    data: {
      ...toWorkspace(workspace, names),
      access,
      projects: full,
      collaborators,
      datasetCount: sum('datasets'),
      noteCount: sum('notes'),
    },
    meta: META,
  };
}

export async function createWorkspace(userId, { name, description }) {
  const now = new Date();
  const { _id } = await Workspace.create({
    _id: newId(name, 'workspace'),
    name,
    description,
    ownerId: userId,
    visibility: 'private',
    createdAt: now,
    updatedAt: now,
  });
  return getWorkspace(userId, _id);
}

/** Delete workspaces with everything in them. */
export async function deleteWorkspaces(ids) {
  const projects = await Project.find({ workspaceId: { $in: ids } }, { _id: 1 }).lean();
  const inProjects = { projectId: { $in: projects.map(({ _id }) => _id) } };
  await Promise.all([
    Dataset.deleteMany(inProjects),
    SavedQuery.deleteMany(inProjects),
    Note.deleteMany(inProjects),
    Project.deleteMany({ workspaceId: { $in: ids } }),
    Collaborator.deleteMany({ workspaceId: { $in: ids } }),
    Invitation.deleteMany({ workspaceId: { $in: ids } }),
    Workspace.deleteMany({ _id: { $in: ids } }),
  ]);
}

export async function removeWorkspace(userId, workspaceId) {
  ownerOnly((await membership(userId, workspaceId)).access);
  await deleteWorkspaces([workspaceId]);
  return { data: { removed: true }, meta: META };
}

export async function getProject(userId, workspaceId, projectId) {
  const { workspace, access } = await membership(userId, workspaceId);
  const [[project], names] = await Promise.all([
    findProject(workspaceId, projectId).then((found) => withContents([found])),
    people([workspace.ownerId]),
  ]);
  const { id, name, ownerName } = toWorkspace(workspace, names);
  return { data: { workspace: { id, name, ownerName, access }, project }, meta: META };
}

export async function createProject(userId, workspaceId, { name, description }) {
  mayEdit((await membership(userId, workspaceId)).access);
  const now = new Date();
  const project = {
    _id: newId(name, 'project'),
    workspaceId,
    name,
    description,
    objectIds: [],
    createdAt: now,
    updatedAt: now,
  };
  await Project.create(project);
  await touch(workspaceId);
  return { data: (await withContents([project]))[0], meta: META };
}

export async function addNote(user, workspaceId, projectId, { title, body, datasetId }) {
  mayEdit((await membership(user.id, workspaceId)).access);
  await findProject(workspaceId, projectId);
  if (datasetId && !(await Dataset.exists({ _id: datasetId, projectId }))) {
    throw new ApiError('Check the details below.', {
      status: 422,
      code: 'validation',
      fields: { datasetId: 'Choose a dataset of this project.' },
    });
  }
  const now = new Date();
  const note = {
    _id: `note-${randomUUID().slice(0, 8)}`,
    projectId,
    authorId: user.id,
    datasetRef: datasetId || null,
    title,
    body,
    createdAt: now,
    updatedAt: now,
  };
  await Note.create(note);
  await touch(workspaceId, projectId);
  return { data: toNote(note, new Map([[user.id, user]])), meta: META };
}

export async function removeNote(userId, workspaceId, projectId, noteId) {
  const { access } = await membership(userId, workspaceId);
  await findProject(workspaceId, projectId);
  const note = await Note.findOne({ _id: noteId, projectId }).lean();
  if (!note) throw notFound('Note');
  if (access !== 'owner' && note.authorId !== userId) {
    throw forbidden('Only its author or the owner of the workspace can remove a note.');
  }
  await Note.deleteOne({ _id: noteId });
  return { data: { removed: true }, meta: META };
}

/* Frozen datasets (SRS 5.7): a query's answer, kept as it was, with where it came from. */

/** The columns a frozen catalog query keeps, with the types the upload parser uses. */
const COLUMNS = {
  noradId: 'integer',
  name: 'text',
  intlDes: 'text',
  type: 'text',
  orbitClass: 'text',
  country: 'text',
  status: 'text',
  perigeeKm: 'number',
  apogeeKm: 'number',
  inclination: 'number',
  periodMinutes: 'number',
  // The element set the orbit figures come from, so the snapshot can be reproduced.
  elementSetEpoch: 'timestamp',
};

const FIXTURE_SOURCE = {
  source: 'Bundled fixture catalogue',
  endpoint: 'local://fixtures/objects',
  licence: 'Fixture data, no redistribution restriction',
};

const badQuery = (message) => new ApiError(message, { status: 422, code: 'invalid_query' });

/** Every object a catalog query finds, up to ROW_LIMIT, and how many it found in all. */
async function runCatalogQuery(queryJson) {
  let query;
  try {
    query = JSON.parse(queryJson);
  } catch {
    throw badQuery('This query is not valid JSON.');
  }
  const { value, error } = objectsQuery.validate(query);
  if (error) throw badQuery(`This query cannot run: ${error.message}.`);
  const { data } = await listObjects({ ...value, page: 1, pageSize: ROW_LIMIT });
  return data;
}

const toRow = (object) => ({
  ...Object.fromEntries(Object.keys(COLUMNS).map((key) => [key, object[key] ?? null])),
  elementSetEpoch: object.elementSet?.epoch?.toISOString() ?? null,
});

/** Each source that delivered one of the objects, as of its last delivery. */
async function provenanceOf(objects, frozenAt) {
  const used = [...new Set(objects.map(({ dataSource }) => dataSource))];
  const sources = await DataSource.find({ _id: { $in: used } }).lean();
  return used.map((id) => {
    const source = sources.find(({ _id }) => _id === id);
    if (!source) return { ...FIXTURE_SOURCE, retrievedAt: frozenAt };
    const { name, endpoint, licence, health } = source;
    return { source: name, endpoint, retrievedAt: health?.lastSuccessAt ?? frozenAt, licence };
  });
}

/** Run a catalog query and keep its answer, which is never changed again. */
export async function freezeDataset(user, workspaceId, projectId, input) {
  const { queryLabel, queryKind, queryJson } = input;
  mayEdit((await membership(user.id, workspaceId)).access);
  await findProject(workspaceId, projectId);
  if (queryKind !== 'catalog') {
    throw new ApiError(
      'Only catalog queries can be frozen so far. Pass and element-set queries wait for their server routes.',
      { status: 422, code: 'unsupported_query' },
    );
  }

  const found = await runCatalogQuery(queryJson);
  const frozenAt = new Date();
  const [settings, earlier, provenance] = await Promise.all([
    getSettings(),
    Dataset.countDocuments({ projectId }),
    provenanceOf(found.rows, frozenAt),
  ]);
  const rows = found.rows.map(toRow);
  const json = JSON.stringify(rows);
  const dataset = {
    _id: newId(queryLabel, 'snapshot'),
    projectId,
    origin: 'query',
    name: `${queryLabel} (snapshot ${earlier + 1})`,
    queryLabel,
    queryKind,
    queryJson,
    rowCount: found.total,
    rowsStored: rows.length,
    rowsTruncated: found.total > rows.length,
    columns: Object.keys(COLUMNS).length,
    fields: Object.entries(COLUMNS).map(([name, type]) => ({
      name,
      type,
      nullCount: rows.filter((row) => row[name] === null).length,
    })),
    rows,
    sizeBytes: Buffer.byteLength(json),
    frozenBy: user.name,
    immutable: true,
    checksum: `sha256:${createHash('sha256').update(json).digest('hex')}`,
    checksumAlgorithm: 'sha256',
    provenance,
    thresholdsUsed: {
      minElevationDeg: settings.minElevationDeg,
      twilightThresholdDeg: settings.twilightThresholdDeg,
      propagationHorizonDays: settings.propagationHorizonDays,
    },
    createdAt: frozenAt,
    sealedAt: frozenAt,
  };
  await Dataset.create(dataset);
  await Promise.all([
    SavedQuery.updateMany(
      { projectId, 'definition.kind': queryKind, 'definition.json': queryJson },
      { $set: { lastRunAt: frozenAt, lastRowCount: found.total } },
    ),
    touch(workspaceId, projectId),
  ]);
  return { data: toDataset(dataset), meta: META };
}

/** A dataset with its rows and the citation an export carries. */
async function datasetRecord(userId, workspaceId, projectId, datasetId) {
  const { workspace } = await membership(userId, workspaceId);
  const project = await findProject(workspaceId, projectId);
  const stored = await Dataset.findOne({ _id: datasetId, projectId }).lean();
  if (!stored) throw notFound('Dataset');
  const { id, name, ownerName } = toWorkspace(workspace, await people([workspace.ownerId]));
  const dataset = toDataset(stored);
  return {
    workspace: { id, name, ownerName },
    project: { id: project._id, name: project.name },
    dataset,
    citation: citationFor(dataset, project, { name, ownerName }),
  };
}

export async function getDataset(userId, workspaceId, projectId, datasetId) {
  return { data: await datasetRecord(userId, workspaceId, projectId, datasetId), meta: META };
}

/** A dataset's CSV or JSON file, written as its page writes it. */
export async function exportDataset(userId, workspaceId, projectId, datasetId, format) {
  const { dataset, citation } = await datasetRecord(userId, workspaceId, projectId, datasetId);
  if (!dataset.rows?.length) {
    throw new ApiError('This snapshot records a query rather than a copy of its rows.', {
      status: 409,
      code: 'no_rows',
    });
  }
  return datasetExport(dataset, citation)[format];
}

/* Uploaded datasets (SRS 5.7): a file the browser parsed, kept as it arrived. */

const FILE_LIMIT = 25 * 1024 * 1024;
const PRIMITIVE = new Set(['string', 'number', 'boolean']);

/** What is wrong with the parsed file, or null. */
function fileProblem({ fields, rows, rowCount, sizeBytes }) {
  const names = new Set(fields.map(({ name }) => name));
  if (sizeBytes > FILE_LIMIT) return 'The file is larger than 25 MB. Sample it or split it first.';
  if (!fields.length) return 'The file produced no columns.';
  if (!rowCount) return 'The file produced no rows.';
  if (rows.length > ROW_LIMIT) {
    return `Send at most ${ROW_LIMIT.toLocaleString('en')} rows. The row count covers the rest.`;
  }
  if (rowCount < rows.length) return 'The row count is smaller than the rows sent.';
  const tabular = rows.every((row) =>
    Object.entries(row).every(
      ([key, value]) => names.has(key) && (value === null || PRIMITIVE.has(typeof value)),
    ),
  );
  if (!tabular) return 'Every row needs the columns the file declares, each holding one value.';
  return null;
}

/** Keep an uploaded file's columns and rows, frozen on arrival with the file's digest. */
export async function uploadDataset(user, workspaceId, projectId, input) {
  mayEdit((await membership(user.id, workspaceId)).access);
  await findProject(workspaceId, projectId);
  const problem = fileProblem(input);
  if (problem) throw new ApiError(problem, { status: 422, code: 'invalid_file' });

  const { name, notes, filename, format, delimiterLabel, fields, rows, digest } = input;
  const frozenAt = new Date();
  const settings = await getSettings();
  const dataset = {
    _id: newId(name, 'upload'),
    projectId,
    origin: 'upload',
    name,
    filename,
    fileFormat: format,
    delimiterLabel,
    queryLabel: `Uploaded file ${filename}`,
    queryKind: 'upload',
    queryJson: JSON.stringify({ filename, format, delimiter: delimiterLabel }),
    rowCount: input.rowCount,
    rowsStored: rows.length,
    rowsTruncated: input.truncated || input.rowCount > rows.length,
    columns: fields.length,
    fields,
    rows,
    sizeBytes: input.sizeBytes,
    frozenBy: user.name,
    immutable: true,
    // The digest of the whole file, as the browser read it.
    checksum: `${digest.algorithm}:${digest.value}`,
    checksumAlgorithm: digest.algorithm,
    parseWarnings: input.warnings,
    notes,
    provenance: [
      {
        source: `Uploaded file: ${filename}`,
        endpoint: 'upload://local-file',
        retrievedAt: frozenAt,
        licence:
          'Supplied by the uploader. SpaceNova records the file but makes no claim ' +
          'about its licence or its accuracy.',
      },
    ],
    thresholdsUsed: {
      minElevationDeg: settings.minElevationDeg,
      twilightThresholdDeg: settings.twilightThresholdDeg,
      propagationHorizonDays: settings.propagationHorizonDays,
    },
    createdAt: frozenAt,
    sealedAt: frozenAt,
  };
  await Dataset.create(dataset);
  await touch(workspaceId, projectId);
  return { data: toDataset(dataset), meta: META };
}

/* Collaborators (SRS 5.7): invited by email with read or edit access. */

const conflict = (message) => new ApiError(message, { status: 409, code: 'conflict' });

/**
 * Turn the invitations sent to this person's address into memberships. Person 1 signs in only
 * accounts whose address is confirmed, so they reach whoever reads that inbox. Runs before every
 * workspace route, so registering needs nothing from this module.
 */
export async function claimInvitations({ id, email }) {
  const invitations = await Invitation.find({ email }).lean();
  for (const { _id, workspaceId, access, invitedAt } of invitations) {
    await Collaborator.updateOne(
      { _id: `${workspaceId}:${id}` },
      { $setOnInsert: { workspaceId, userId: id, access, invitedAt, acceptedAt: new Date() } },
      { upsert: true },
    );
    await Invitation.deleteOne({ _id });
  }
}

export async function invite(user, workspaceId, { email, access }) {
  const { workspace, access: mine } = await membership(user.id, workspaceId);
  ownerOnly(mine);
  if (email === user.email) throw conflict('You own this workspace.');
  const [account, waiting] = await Promise.all([
    User.findOne({ email }, { _id: 1 }).lean(),
    Invitation.exists({ workspaceId, email }),
  ]);
  const member = account && (await Collaborator.exists({ workspaceId, userId: account._id }));
  if (waiting || member) throw conflict('That person is already a collaborator.');

  const invitation = {
    _id: `invite-${randomUUID().slice(0, 8)}`,
    workspaceId,
    email,
    access,
    invitedBy: user.id,
    invitedAt: new Date(),
  };
  await Invitation.create(invitation);
  const url = `${config.clientOrigin}/app/research/${workspaceId}`;
  try {
    const mail = invitationMail({
      inviterName: user.name,
      workspaceName: workspace.name,
      access,
      url,
    });
    await sendMail({ to: email, ...mail });
  } catch (error) {
    // An invitation nobody was told about would wait for ever.
    await Invitation.deleteOne({ _id: invitation._id });
    throw error;
  }
  return { data: toInvitation(invitation), meta: META };
}

/** Change a collaborator's access, or a waiting invitation's. The id is either's userId. */
export async function updateCollaborator(userId, workspaceId, memberId, { access }) {
  ownerOnly((await membership(userId, workspaceId)).access);
  const [member, invitation] = await Promise.all([
    Collaborator.updateOne({ workspaceId, userId: memberId }, { $set: { access } }),
    Invitation.updateOne({ _id: memberId, workspaceId }, { $set: { access } }),
  ]);
  if (!member.matchedCount && !invitation.matchedCount) throw notFound('Collaborator');
  return {
    data: (await collaboratorsOf(workspaceId)).find((row) => row.userId === memberId),
    meta: META,
  };
}

export async function removeCollaborator(userId, workspaceId, memberId) {
  ownerOnly((await membership(userId, workspaceId)).access);
  const [member, invitation] = await Promise.all([
    Collaborator.deleteOne({ workspaceId, userId: memberId }),
    Invitation.deleteOne({ _id: memberId, workspaceId }),
  ]);
  if (!member.deletedCount && !invitation.deletedCount) throw notFound('Collaborator');
  return { data: { removed: true }, meta: META };
}

/**
 * A deleted account takes the workspaces it owns, its memberships and notes in other workspaces,
 * and invitations to its address. A dataset it froze elsewhere is that workspace's sealed record.
 */
/** Delete this person's records in this module. Account deletion calls it (profile/service.js). */
export async function deleteUserData(userId) {
  const owned = await Workspace.find({ ownerId: userId }, { _id: 1 }).lean();
  await deleteWorkspaces(owned.map(({ _id }) => _id));
  await Collaborator.deleteMany({ userId });
  await Note.deleteMany({ authorId: userId });
  const user = await User.findById(userId, { email: 1 }).lean();
  if (user) await Invitation.deleteMany({ email: user.email });
}
