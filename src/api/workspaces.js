/** The http version of src/api/workspaces.js. Switch it on with VITE_API_WORKSPACES=http. */

import { request } from '../request.js';

const ws = (workspaceId) => `/workspaces/${encodeURIComponent(workspaceId)}`;
const project = (workspaceId, projectId) =>
  `${ws(workspaceId)}/projects/${encodeURIComponent(projectId)}`;
const person = (workspaceId, userId) =>
  `${ws(workspaceId)}/collaborators/${encodeURIComponent(userId)}`;

export default {
  list: () => request('GET', '/workspaces'),
  get: (workspaceId) => request('GET', ws(workspaceId)),
  create: (body) => request('POST', '/workspaces', body),
  remove: (workspaceId) => request('DELETE', ws(workspaceId)),
  project: (workspaceId, projectId) => request('GET', project(workspaceId, projectId)),
  createProject: (workspaceId, body) => request('POST', `${ws(workspaceId)}/projects`, body),
  freezeDataset: (workspaceId, projectId, body) =>
    request('POST', `${project(workspaceId, projectId)}/datasets`, body),
  uploadDataset: (workspaceId, projectId, body) =>
    request('POST', `${project(workspaceId, projectId)}/datasets/upload`, body),
  dataset: (workspaceId, projectId, datasetId) =>
    request('GET', `${project(workspaceId, projectId)}/datasets/${encodeURIComponent(datasetId)}`),
  addNote: (workspaceId, projectId, body) =>
    request('POST', `${project(workspaceId, projectId)}/notes`, body),
  removeNote: (workspaceId, projectId, noteId) =>
    request('DELETE', `${project(workspaceId, projectId)}/notes/${encodeURIComponent(noteId)}`),
  invite: (workspaceId, body) => request('POST', `${ws(workspaceId)}/collaborators`, body),
  updateCollaborator: (workspaceId, userId, patch) =>
    request('PATCH', person(workspaceId, userId), patch),
  removeCollaborator: (workspaceId, userId) => request('DELETE', person(workspaceId, userId)),
};
