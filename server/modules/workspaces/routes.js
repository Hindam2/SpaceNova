import { Router } from 'express';
import { requireCapability } from '../../lib/auth-context.js';
import { answer, download } from '../../lib/envelope.js';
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

const PROJECT = '/workspaces/:workspaceId/projects/:projectId';
const PEOPLE = '/workspaces/:workspaceId/collaborators';

router.use('/workspaces', requireCapability('research'), async (req, res, next) => {
  await service.claimInvitations(req.user);
  next();
});

router.get(
  '/workspaces',
  answer((req) => service.listWorkspaces(req.user.id)),
);

router.post(
  '/workspaces',
  validate(workspaceBody),
  answer((req) => service.createWorkspace(req.user.id, req.input), { status: 201 }),
);

router.get(
  '/workspaces/:workspaceId',
  answer((req) => service.getWorkspace(req.user.id, req.params.workspaceId)),
);

router.delete(
  '/workspaces/:workspaceId',
  answer((req) => service.removeWorkspace(req.user.id, req.params.workspaceId)),
);

router.post(
  '/workspaces/:workspaceId/projects',
  validate(projectBody),
  answer((req) => service.createProject(req.user.id, req.params.workspaceId, req.input), {
    status: 201,
  }),
);

router.get(
  PROJECT,
  answer(({ user, params }) => service.getProject(user.id, params.workspaceId, params.projectId)),
);

router.post(
  `${PROJECT}/notes`,
  validate(noteBody),
  answer(
    ({ user, params, input }) => service.addNote(user, params.workspaceId, params.projectId, input),
    { status: 201 },
  ),
);

router.delete(
  `${PROJECT}/notes/:noteId`,
  answer(({ user, params }) =>
    service.removeNote(user.id, params.workspaceId, params.projectId, params.noteId),
  ),
);

router.post(
  `${PROJECT}/datasets`,
  validate(freezeBody),
  answer(
    ({ user, params, input }) =>
      service.freezeDataset(user, params.workspaceId, params.projectId, input),
    { status: 201 },
  ),
);

router.post(
  `${PROJECT}/datasets/upload`,
  validate(uploadBody),
  answer(
    ({ user, params, input }) =>
      service.uploadDataset(user, params.workspaceId, params.projectId, input),
    { status: 201 },
  ),
);

router.get(
  `${PROJECT}/datasets/:datasetId/export`,
  validate(exportQuery, 'query'),
  download(({ user, params, input }) =>
    service.exportDataset(
      user.id,
      params.workspaceId,
      params.projectId,
      params.datasetId,
      input.format,
    ),
  ),
);

// There is no route that changes a dataset: a correction is a new dataset beside it.
router.get(
  `${PROJECT}/datasets/:datasetId`,
  answer(({ user, params }) =>
    service.getDataset(user.id, params.workspaceId, params.projectId, params.datasetId),
  ),
);

router.post(
  PEOPLE,
  validate(inviteBody),
  answer((req) => service.invite(req.user, req.params.workspaceId, req.input), { status: 201 }),
);

router.patch(
  `${PEOPLE}/:userId`,
  validate(accessBody),
  answer(({ user, params, input }) =>
    service.updateCollaborator(user.id, params.workspaceId, params.userId, input),
  ),
);

router.delete(
  `${PEOPLE}/:userId`,
  answer(({ user, params }) =>
    service.removeCollaborator(user.id, params.workspaceId, params.userId),
  ),
);
