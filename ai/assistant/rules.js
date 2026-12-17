import { DISCLAIMER } from './agent.js';

/*
 * The rules of plan task 8, checked on the server after the model answers. The prompt asks for
 * them; these checks make sure of the two that can be checked mechanically and report the rest:
 *
 *   - operational, navigational or collision questions always end with the SRS disclaimer
 *     (added here when the model left it out);
 *   - every figure in the answer appears in a tool result (figures that do not are reported,
 *     logged on the server and counted as a failure by the evaluation runner).
 *
 * "No tool changes data" holds by construction: every adapter method only reads.
 */

const SAFETY_WORDS = [
  /collision|conjunction|avoidance|debris strike|close approach/i,
  /navigat|steer|guidance|manoeuvr|maneuver|burn|deorbit/i,
  /operational|mission[- ]critical|safety[- ]critical|flight[- ]safety|certif/i,
  /\b(aircraft|airspace|drone|ship) (safe|safety|route)/i,
];

/** Whether the question is about operational, navigational or collision use. */
export function needsDisclaimer(question) {
  return SAFETY_WORDS.some((pattern) => pattern.test(question));
}

/** The answer, with the disclaimer at the end when the question needs it and it is missing. */
export function withDisclaimer(text, question) {
  if (!needsDisclaimer(question) || text.includes(DISCLAIMER)) return text;
  return `${text.trimEnd()}\n\n${DISCLAIMER}`;
}

/** Numbers that need no source: list markers, small counts written as words' stand-ins, years. */
const TRIVIAL = (value, raw) =>
  (Number.isInteger(value) && value >= 0 && value <= 10) ||
  (/^\d{4}$/.test(raw) && value >= 1957 && value <= 2100);

/** Every number in a text: integers, decimals and the hours and minutes of a clock time. */
export function figuresIn(text) {
  const clean = text
    .replace(/\]\([^)]*\)/g, ']') // link targets hold ids, not figures
    .replace(new RegExp(DISCLAIMER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), '');
  const figures = [];
  for (const match of clean.matchAll(/(\d{1,2}):(\d{2})(?::\d{2})?|-?\d+(?:[.,]\d+)*/g)) {
    if (match[1]) figures.push({ raw: match[0], time: [Number(match[1]), Number(match[2])] });
    else {
      const raw = match[0].replace(/,(?=\d{3}\b)/g, '');
      figures.push({ raw: match[0], value: Number(raw.replace(',', '.')) });
    }
  }
  return figures;
}

/** All the numbers and clock times found in the tool results of one answer. */
function sourceFigures(toolTexts) {
  const numbers = [];
  const minutes = new Set();
  for (const text of toolTexts) {
    for (const match of text.matchAll(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi))
      numbers.push(Number(match[0]));
    for (const match of text.matchAll(/T(\d{2}):(\d{2})/g)) {
      minutes.add(Number(match[1]) * 60 + Number(match[2]));
    }
  }
  return { numbers, minutes };
}

/** Does a figure written with `raw`'s precision match a source number, allowing rounding and percent? */
function matches(value, raw, numbers) {
  const decimals = (raw.split(/[.,]/)[1] ?? '').length;
  const tolerance = 0.5 * 10 ** -decimals + 1e-9;
  return numbers.some(
    (n) =>
      Math.abs(Math.abs(n) - Math.abs(value)) <= tolerance ||
      Math.abs(Math.abs(n * 100) - Math.abs(value)) <= tolerance || // 0.92 written as 92 %
      Math.abs(Math.abs(n) - Math.abs(value)) <= Math.max(1, Math.abs(n) * 0.005), // rounded large figures
  );
}

/**
 * The figures in an answer that no tool result supports. A clock time matches a tool time within
 * one minute (answers round to the minute).
 */
export function unsupportedFigures(text, toolTexts) {
  const { numbers, minutes } = sourceFigures(toolTexts);
  return figuresIn(text)
    .filter((figure) => {
      if (figure.time) {
        const [h, m] = figure.time;
        const t = h * 60 + m;
        return ![t - 1, t, t + 1].some((x) => minutes.has((x + 1440) % 1440));
      }
      if (TRIVIAL(figure.value, figure.raw)) return false;
      return !matches(figure.value, figure.raw, numbers);
    })
    .map((figure) => figure.raw);
}
