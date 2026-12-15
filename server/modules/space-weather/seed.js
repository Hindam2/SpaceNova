/** The sample of a time series closest to a moment. */
function nearest(series, at) {
  const distance = (sample) => Math.abs(Date.parse(sample.t) - Date.parse(at));
  return series.reduce((best, sample) => (distance(sample) < distance(best) ? sample : best));
}

export default {
  /** The fixture series, marked as such so that the first real run replaces it. */
  spaceweathersamples: ({ spaceWeather: { kpSeries, solarWind, xray, radio } }) =>
    kpSeries
      .filter((sample) => !sample.forecast)
      .map(({ t, kp }) => ({
        _id: `fixture-${t}`,
        timestamp: t,
        kp,
        kpAt: t,
        solarWindSpeed: nearest(solarWind, t).speedKms,
        bz: nearest(solarWind, t).bzNt,
        bt: nearest(solarWind, t).btNt,
        xrayFlux: nearest(xray, t).longFlux,
        f107: nearest(radio, t).f107,
        sourceId: 'fixture',
      })),
};
