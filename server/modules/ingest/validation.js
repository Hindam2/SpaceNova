/** A provider answered, but with something that must not be stored (SRS 5.10.3, G.2). */
export class InvalidResponse extends Error {
  constructor(problems) {
    const more = problems.length > 3 ? ` and ${problems.length - 3} more` : '';
    super(`The response failed validation: ${problems.slice(0, 3).join('; ')}${more}.`);
    this.name = 'InvalidResponse';
    this.problems = problems;
  }
}

/** The value as the schema cleans it, or an InvalidResponse that names every problem. */
export function checkSchema(schema, value) {
  const { value: clean, error } = schema.validate(value, { abortEarly: false, allowUnknown: true });
  if (error) throw new InvalidResponse(error.details.map((detail) => detail.message));
  return clean;
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new InvalidResponse(['the body is not JSON']);
  }
}

/** NOAA and Open-Meteo write UTC times without the Z, which JavaScript would read as local time. */
export function utc(time) {
  return new Date(/Z$|[+-]\d\d:?\d\d$/.test(time) ? time : `${time}Z`);
}
