/**
 * The seeded log keeps each entry's object name and adds the site it was logged from, as a new
 * entry does, so the log reads the same after a site is edited or deleted.
 */
export default {
  observations: ({ observations, locations }) => {
    const sites = new Map(
      locations.map(({ id, name, latitude, longitude, altitudeM }) => [
        id,
        { name, latitude, longitude, altitude: altitudeM },
      ]),
    );
    return observations.map(
      ({ id, locationName, outcomeLabel, outcomeTone, reportedMagnitude, ...entry }) => ({
        _id: id,
        // The fixtures' observer, who owns every seeded location, plan and log entry.
        userId: 'layla-haddad',
        ...entry,
        site: sites.get(entry.locationId),
        magnitude: reportedMagnitude,
      }),
    );
  },
};
