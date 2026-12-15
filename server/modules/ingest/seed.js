import { SOURCES } from './sources.js';

export default {
  /** The real providers. None has run yet, so every screen starts on the fixtures. */
  datasources: () =>
    SOURCES.map((source) => ({
      ...source,
      health: {
        status: 'pending',
        recordsStored: 0,
        requests: [],
        failures: [],
        validationFailures: [],
        latenciesMs: [],
      },
    })),
};
