const SAMPLES = 16;
export const HANDWRITING_VERSION = 'slm-median-1';

// Hanzi Writer medians use a 1024-unit y-up view box with baseline at 900.
const normalizedMedian = median => median.map(([x, y]) => [x / 1024, (900 - y) / 1024]);
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const writingCharacters = hanzi => [...hanzi].filter(char => /\p{Unified_Ideograph}/u.test(char));

function bounds(points) {
  const xs = points.map(point => point[0]), ys = points.map(point => point[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function resample(points) {
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + distance(points[i - 1], points[i]));
  const length = cumulative.at(-1);
  if (length < 0.005) return { length, samples: Array(SAMPLES).fill(points[0]) };
  let segment = 1;
  const samples = Array.from({ length: SAMPLES }, (_, index) => {
    if (index === 0) return points[0];
    if (index === SAMPLES - 1) return points.at(-1);
    const at = length * index / (SAMPLES - 1);
    while (cumulative[segment] < at) segment++;
    const ratio = (at - cumulative[segment - 1]) / (cumulative[segment] - cumulative[segment - 1]);
    const start = points[segment - 1], end = points[segment];
    return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio];
  });
  return { length, samples };
}

function measure(actual, expected) {
  const trace = resample(actual), model = resample(expected);
  const errors = trace.samples.map((point, index) => distance(point, model.samples[index]));
  return {
    mean: errors.reduce((sum, error) => sum + error, 0) / SAMPLES,
    max: Math.max(...errors),
    endpoints: Math.max(errors[0], errors.at(-1)),
    length: trace.length,
    expectedLength: model.length
  };
}

function goodStroke({ mean, max, endpoints, length, expectedLength }, guided) {
  // Guided grading must accept traces already accepted by the legacy Hanzi
  // Writer quiz, while the Worker still enforces canonical stroke shape/order.
  return length >= Math.max(0.012, expectedLength * 0.5)
    && length <= expectedLength * 1.55 + 0.035
    && mean <= (guided ? 0.16 : 0.115)
    && max <= (guided ? 0.20 : 0.21)
    && endpoints <= (guided ? 0.18 : 0.18);
}

export function validWritingCells(cells) {
  return Array.isArray(cells) && cells.length <= 7 && cells.every(strokes =>
    Array.isArray(strokes) && strokes.length <= 36 && strokes.every(stroke =>
      Array.isArray(stroke) && stroke.length > 0 && stroke.length <= 40 && stroke.every(point =>
        Array.isArray(point) && point.length === 2 && point.every(n => Number.isInteger(n) && n >= 0 && n <= 1000))));
}

export function compareWritingReferences(inventory) {
  const alternatives = new Map();
  for (const reference of Object.values(inventory)) {
    const size = reference.medians.length;
    if (!alternatives.has(size)) alternatives.set(size,[]);
    alternatives.get(size).push({ reference,strokes:reference.medians.map(normalizedMedian) });
  }
  return alternatives;
}

export function evaluateWriting(cells, references, { guided = false, alternatives } = {}) {
  const fail = (reason, cell = 0, stroke = 0) => ({ outcome:'failed', reason, cell, stroke, version:HANDWRITING_VERSION });
  if (!validWritingCells(cells) || cells.length !== references.length) return fail('sequence');
  if (!cells.some(strokes => strokes.length)) return fail('empty');
  for (let cell = 0; cell < references.length; cell++) {
    const expected = references[cell].medians.map(normalizedMedian);
    const actual = cells[cell].map(stroke => stroke.map(([x, y]) => [x / 1000, y / 1000]));
    if (actual.length !== expected.length) return fail('strokeCount', cell, actual.length > expected.length ? expected.length : actual.length);
    const results = actual.map((stroke, index) => measure(stroke, expected[index]));
    const firstBad = results.findIndex(result => !goodStroke(result, guided));
    if (firstBad >= 0) return fail('strokeShape', cell, firstBad);
    const [minX, minY, maxX, maxY] = bounds(actual.flat());
    const [refMinX, refMinY, refMaxX, refMaxY] = bounds(expected.flat());
    const error = results.reduce((sum, result) => sum + result.mean, 0) / results.length;
    if (Math.abs(maxX - minX - (refMaxX - refMinX)) > 0.20
        || Math.abs(maxY - minY - (refMaxY - refMinY)) > 0.20
        || error > (guided ? 0.16 : 0.095)) {
      return fail('structure', cell);
    }
    for (const other of alternatives?.get(actual.length) || []) {
      if (other.reference === references[cell] || error < 0.018) continue;
      let total = 0;
      const limit = (error - 0.018) * actual.length;
      for (let i=0; i<actual.length && total<=limit; i++) total += measure(actual[i],other.strokes[i]).mean;
      if (total < limit) return fail('differentCharacter',cell);
    }
  }
  return { outcome:'passed', version:HANDWRITING_VERSION };
}
