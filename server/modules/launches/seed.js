export default {
  /** The fixture schedule, marked as such so that the first real run replaces it. */
  launches: ({ launches }) =>
    launches.map(({ id, windowOpen, statusKey, upcoming, source, ...launch }) => ({
      _id: id,
      ...launch,
      windowStart: windowOpen,
      status: statusKey,
      sourceId: 'fixture',
    })),
};
