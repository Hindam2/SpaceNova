import { useMemo } from 'react';
import { passes as passesApi } from '../api/index.js';
import { useApi } from './useApi.js';

/** The fields of a pass the "Will I see it?" model reads; nothing else leaves the screen. */
const featuresOf = (p) => ({
  id: p.id,
  tca: p.tca,
  maxElevation: p.maxElevation,
  azimuthTca: p.azimuthTca,
  durationSeconds: p.durationSeconds,
  magnitude: p.magnitude,
  sunElevation: p.sunElevation,
  cloudCover: p.cloudCover,
  freshness: { ageHours: p.freshness?.ageHours ?? null },
});

/**
 * The model's chance of seeing each visible pass (AI 1), by pass id. Only visible passes are
 * asked about: the model learned from passes the planner called visible. When the model cannot
 * answer, the map is empty and the screens show nothing.
 */
export function useSuccessChance(passes, locationId) {
  const visible = useMemo(() => (passes ?? []).filter((p) => p.visibility?.visible).slice(0, 200), [passes]);
  const result = useApi(
    () => passesApi.successChance({ locationId, passes: visible.map(featuresOf) }),
    [visible.map((p) => p.id).join(','), locationId],
    { enabled: visible.length > 0 },
  );
  const data = result.data;
  return useMemo(() => {
    if (!data?.available) return { byPass: new Map(), info: null };
    return {
      byPass: new Map(data.estimates.map((e) => [e.passId, e.probability])),
      info: {
        modelVersion: data.modelVersion,
        experimental: data.experimental,
        realLogCount: data.realLogCount,
      },
    };
  }, [data]);
}
