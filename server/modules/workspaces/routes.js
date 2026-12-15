import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { send } from '../../lib/envelope.js';
import { validate } from '../../lib/validate.js';
import {
  accessBody,
  exportQuery,
  freezeBody,
  inviteBody,
  noteBody,
  projectBody,
  uploadBody,
  workspaceBody,
} from './schema.js';
import * as service from './service.js';

const router = Router();
export default router;

const LABEL = { sourceLabel: 'Research workspaces' };
const PROJECT = '/workspaces/:workspaceId/projects/:projectId';

router.use('/workspaces', requireCapability('research'), async (req, res, next) => {
  await service.claimInvitations(req.user);
  next();
});

router.get('/workspaces', async (req, res) => {
  send(res, await service.listWorkspaces(req.user.id), LABEL);
});

router.post('/workspaces', validate(workspaceBody), async (req, res) => {
  res.status(201);
  send(res, await service.createWorkspace(req.user.id, req.input));
});

router.get('/workspaces/:workspaceId', async (req, res) => {
  send(res, await service.getWorkspace(req.user.id, req.params.workspaceId), LABEL);
});

router.delete('/workspaces/:workspaceId', async (req, res) => {
  send(res, await service.removeWorkspace(req.user.id, req.params.workspaceId));
});

router.post('/workspaces/:workspaceId/projects', validate(projectBody), async (req, res) => {
  res.status(201);
  send(res, await service.createProject(req.user.id, req.params.workspaceId, req.input));
});

router.get(PROJECT, async (req, res) => {
  const { workspaceId, projectId } = req.params;
  send(res, await service.getProject(req.user.id, workspaceId, projectId));
});

router.post(`${PROJECT}/notes`, validate(noteBody), async (req, res) => {
  const { workspaceId, projectId } = req.params;
  res.status(201);
  send(res, await service.addNote(req.user, workspaceId, projectId, req.input));
});

router.delete(`${PROJECT}/notes/:noteId`, async (req, res) => {
  const { workspaceId, projectId, noteId } = req.params;
  send(res, await service.removeNote(req.user.id, workspaceId, projectId, noteId));
});

router.post(`${PROJECT}/datasets`, validate(freezeBody), async (req, res) => {
  const { workspaceId, projectId } = req.params;
  res.status(201);
  send(res, await service.freezeDataset(req.user, workspaceId, projectId, req.input));
});

router.post(`${PROJECT}/datasets/upload`, validate(uploadBody), async (req, res) => {
  const { workspaceId, projectId } = req.params;
  res.status(201);
  send(res, await service.uploadDataset(req.user, workspaceId, projectId, req.input));
});

router.get(
  `${PROJECT}/datasets/:datasetId/export`,
  validate(exportQuery, 'query'),
  async (req, res) => {
    const { workspaceId, projectId, datasetId } = req.params;
    const { filename, text, type } = await service.exportDataset(
      req.user.id,
      workspaceId,
      projectId,
      datasetId,
      req.input.format,
    );
    res.attachment(filename).type(type).send(text);
  },
);

// There is no route that changes a dataset: a correction is a new dataset beside it.
router.get(`${PROJECT}/datasets/:datasetId`, async (req, res) => {
  const { workspaceId, projectId, datasetId } = req.params;
  send(res, await service.getDataset(req.user.id, workspaceId, projectId, datasetId));
});

const PEOPLE = '/workspaces/:workspaceId/collaborators';

router.post(PEOPLE, validate(inviteBody), async (req, res) => {
  res.status(201);
  send(res, await service.invite(req.user, req.params.workspaceId, req.input));
});

router.patch(`${PEOPLE}/:userId`, validate(accessBody), async (req, res) => {
  const { workspaceId, userId } = req.params;
  send(res, await service.updateCollaborator(req.user.id, workspaceId, userId, req.input));
});

router.delete(`${PEOPLE}/:userId`, async (req, res) => {
  const { workspaceId, userId } = req.params;
  send(res, await service.removeCollaborator(req.user.id, workspaceId, userId));
});
