import { sealDatasets } from './schema.js';

/**
 * The seeded datasets, each with the seal that MongoDB's rule for datasets wants. Seeding also
 * puts that rule on a database that is older than it.
 */
export default {
  datasets: async ({ workspaces }) => {
    await sealDatasets();
    const sealedAt = new Date();
    return workspaces.flatMap((workspace) =>
      workspace.projects.flatMap((project) =>
        project.datasets.map(({ id, frozenAt, ...dataset }) => ({
          _id: id,
          projectId: project.id,
          origin: 'query',
          ...dataset,
          createdAt: frozenAt,
          sealedAt,
        })),
      ),
    );
  },
};
