/**
 * Identifies the most likely "item section" of an OCR receipt using
 * structural, numeric and geometric heuristics only — no semantic keywords,
 * no language-specific dictionaries, no script assumptions. Independent of
 * React components; input lines are never modified or discarded.
 */

import { type OcrFrame, type OcrLine } from '@/domain/receipt-parser';

/** Per-line classification derived from text content. */
export type LineKind = 'text' | 'numeric' | 'mixed' | 'empty';

/** A detected candidate region of the receipt. */
export type SectionCandidate = {
  /** Inclusive index of the first line in reading order. */
  startIndex: number;
  /** Inclusive index of the last line in reading order. */
  endIndex: number;
  /** Bounding box of the region in pixels (undefined without geometry). */
  frame?: OcrFrame;
  /** Relative score of this region (higher is better). */
  score: number;
};

/** Compact, machine-readable signals used by the detector. */
export type SectionDiagnostics = {
  /** Whether every line carried usable bounding-box geometry. */
  hasGeometry: boolean;
  /** Whether word-level elements were available. */
  hasWords: boolean;
  /** Lines classified as numeric or mixed. */
  numericLineCount: number;
  /** Text lines directly adjacent (reading order) to a numeric line. */
  adjacentTextCount: number;
  /** Most frequent vertical gap between consecutive visual rows (pixels). */
  medianLineGap: number;
  /** Whether numeric tokens recur in a consistent horizontal column. */
  hasAlignedNumericColumn: boolean;
  /** Number of candidate regions found. */
  candidateCount: number;
  /** True when multiple plausible regions compete. */
  ambiguous: boolean;
};

export type ItemSection = {
  /** Most likely item-section boundaries (null when nothing plausible). */
  region: SectionCandidate | null;
  /** Original OCR lines inside the selected region, reading order. */
  includedLines: OcrLine[];
  /** Original OCR lines outside the selected region, reading order. */
  excludedLines: OcrLine[];
  /** Other plausible regions (empty when unambiguous). */
  alternatives: SectionCandidate[];
  /** 0..1 confidence; lower when evidence is weak or ambiguous. */
  confidence: number;
  /** Compact diagnostics describing the signals used. */
  diagnostics: SectionDiagnostics;
};

/** Splits a line into whitespace-separated tokens. */
export function tokenize(text: string): string[] {
  return text.trim().split(/\s+/).filter((t) => t.length > 0);
}

/**
 * Numeric-looking token: digits with optional ./, separators, e.g. "12.00",
 * "9,50", "1.234,56", "123456789". Deliberately loose — a number alone never
 * identifies an item row; repetition and layout do.
 */
const NUMERIC_TOKEN_RE = /^\d+(?:[.,]\d+)*$/;

export function isNumericToken(token: string): boolean {
  return NUMERIC_TOKEN_RE.test(token.trim());
}

/** Classifies a line by its token composition. */
export function classifyLineKind(text: string): LineKind {
  const tokens = tokenize(text);
  if (tokens.length === 0) return 'empty';

  let numeric = 0;
  for (const token of tokens) {
    if (isNumericToken(token)) numeric++;
  }
  if (numeric === 0) return 'text';
  if (numeric === tokens.length) return 'numeric';
  return 'mixed';
}

/** Most frequent value; ties break toward the smaller value. Empty -> 0. */
function mode(values: number[]): number {
  if (values.length === 0) return 0;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0];
  let bestCount = 0;
  for (const [value, count] of counts) {
    if (count > bestCount || (count === bestCount && value < best)) {
      best = value;
      bestCount = count;
    }
  }
  return best;
}

/** Clamps a value to [min, max]. */
function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Horizontal extent of the receipt derived from the lines themselves
 * (relative coordinates, no fixed image positions).
 */
function horizontalExtent(lines: OcrLine[]): { left: number; right: number } {
  let left = Infinity;
  let right = -Infinity;
  for (const line of lines) {
    left = Math.min(left, line.frame.x);
    right = Math.max(right, line.frame.x + line.frame.width);
  }
  if (!Number.isFinite(left) || !Number.isFinite(right) || right <= left) {
    return { left: 0, right: 0 };
  }
  return { left, right };
}

type Row = {
  lines: OcrLine[];
  top: number;
  bottom: number;
  /** Whether any line in the row contains a numeric token. */
  hasNumeric: boolean;
};

/**
 * Groups lines into visual rows by vertical span overlap: one item may span
 * several OCR lines, and several lines may share one visual row. Without
 * geometry every line is its own row, in reading order.
 */
function groupIntoRows(lines: OcrLine[], withGeometry: boolean): Row[] {
  if (!withGeometry) {
    return lines.map((line) => ({
      lines: [line],
      top: 0,
      bottom: 0,
      hasNumeric:
        classifyLineKind(line.text) === 'numeric' ||
        classifyLineKind(line.text) === 'mixed',
    }));
  }

  const prepared = [...lines]
    .sort((a, b) => a.frame.y - b.frame.y)
    .map((line) => ({
      line,
      top: line.frame.y,
      bottom: line.frame.y + line.frame.height,
    }));

  const rows: Row[] = [];
  for (const item of prepared) {
    const row = rows.find((r) => item.top < r.bottom && item.bottom > r.top);
    if (row) {
      row.lines.push(item.line);
      row.top = Math.min(row.top, item.top);
      row.bottom = Math.max(row.bottom, item.bottom);
      const kind = classifyLineKind(item.line.text);
      if (kind === 'numeric' || kind === 'mixed') row.hasNumeric = true;
    } else {
      const kind = classifyLineKind(item.line.text);
      rows.push({
        lines: [item.line],
        top: item.top,
        bottom: item.bottom,
        hasNumeric: kind === 'numeric' || kind === 'mixed',
      });
    }
  }
  return rows;
}

/**
 * Detects a recurring numeric column: the horizontal band (relative
 * coordinates) where numeric tokens of repeated rows align. Requires word
 * elements; returns null when alignment is too weak to trust.
 */
function detectNumericColumn(
  rows: Row[],
  extent: { left: number; right: number }
): { x0: number; x1: number } | null {
  const width = extent.right - extent.left;
  if (width <= 0) return null;

  // Relative left edges of every numeric token, in receipt order.
  const lefts: number[] = [];
  for (const row of rows) {
    for (const line of row.lines) {
      for (const word of line.elements ?? []) {
        if (isNumericToken(word.text)) {
          lefts.push((word.frame.x - extent.left) / width);
        }
      }
    }
  }
  if (lefts.length < 2) return null;

  // Cluster the left edges: tokens within a relative tolerance share a
  // column. Pick the largest cluster as the numeric column.
  const tolerance = 0.08;
  const sorted = [...lefts].sort((a, b) => a - b);
  let bestStart = sorted[0];
  let bestCount = 0;
  let clusterStart = sorted[0];
  let clusterCount = 0;
  for (let i = 0; i < sorted.length; i++) {
    if (i > 0 && sorted[i] - clusterStart > tolerance) {
      clusterStart = sorted[i];
      clusterCount = 1;
    } else {
      clusterCount++;
    }
    if (clusterCount > bestCount) {
      bestCount = clusterCount;
      bestStart = clusterStart;
    }
  }
  if (bestCount < 2) return null;

  // Column band spans the clustered tokens (numeric columns have width).
  const inCluster = sorted.filter((v) => v >= bestStart && v <= bestStart + tolerance);
  const x0 = clamp(inCluster[0], 0, 1);
  const x1 = clamp(inCluster[inCluster.length - 1], 0, 1);
  return { x0, x1 };
}

// ---------------------------------------------------------------------------
// Candidate regions
// ---------------------------------------------------------------------------

/** Heuristic constants; all thresholds are relative to the receipt itself. */
const GAP_BREAK_FACTOR = 3; // gap > 3x rhythm ends a row cluster
const LEADING_GAP_FACTOR = 2; // leading text row gap above this is a header
const LARGE_GAP_FACTOR = 2.5; // soft penalty inside a region
const COLUMN_TOLERANCE = 0.05;
const MIN_NUMERIC_ROWS = 2; // repetition requirement
const AMBIGUITY_RATIO = 0.85;
// Evidence required to accept a lone text row above a cluster as a one-item
// name instead of a header: a tight leading gap plus a rhythm corroborated
// by extra numeric-row gaps and an aligned numeric column the text row
// stays clear of (a column header would reach into it).
const LEADING_NAME_GAP_FACTOR = 1.5;
const RHYTHM_GAP_SAMPLES = 2;

type Cluster = {
  /** Row indices of the cluster's numeric rows. */
  numericRows: number[];
  /** Row indices of interior text rows (multi-line item names). */
  textRows: number[];
  /**
   * Row index of a leading text row that repeats inside the cluster
   * (multi-line item name pattern), or -1 when none. Kept separate from
   * textRows so boundaries can exclude it while it still scores.
   */
  leading: number;
};

/** Sum of row gaps spanning from row `from` to row `to` (exclusive). */
function spanGaps(gaps: number[], from: number, to: number): number {
  let span = 0;
  for (let g = from; g < to; g++) span += gaps[g];
  return span;
}

/**
 * Decides whether a lone text row directly above a numeric cluster is a
 * one-item name rather than a header. Geometry-only evidence: a tight
 * leading gap near the item-row rhythm, a rhythm corroborated by extra
 * numeric-row gaps, and horizontal clearance from the numeric column —
 * a column header spans into it. Weak evidence keeps the row excluded.
 */
function loneLeadingRowIsName(
  row: Row,
  leadingGap: number,
  medianGap: number,
  gaps: number[],
  rows: Row[],
  numericColumn: { x0: number; x1: number } | null,
  extent: { left: number; right: number }
): boolean {
  if (row.hasNumeric) return false;
  if (medianGap <= 0) return false;
  const numericRowGaps = gaps.filter(
    (_, i) => rows[i].hasNumeric || rows[i + 1]?.hasNumeric
  );
  if (numericRowGaps.length < RHYTHM_GAP_SAMPLES) return false;
  if (leadingGap > medianGap * LEADING_NAME_GAP_FACTOR) return false;
  if (numericColumn && extent.right > extent.left) {
    const right = row.lines.reduce(
      (max, line) => Math.max(max, line.frame.x + line.frame.width),
      -Infinity
    );
    const colStart = extent.left + numericColumn.x0 * (extent.right - extent.left);
    if (right >= colStart - COLUMN_TOLERANCE * (extent.right - extent.left)) {
      return false;
    }
  }
  return true;
}

/**
 * Groups rows into clusters. With geometry, consecutive rows belong to the
 * same cluster when the gap between them is within GAP_BREAK_FACTOR of the
 * median row gap — text rows between numeric rows are bridged naturally
 * (a multi-line item). Without geometry, rows within one reading-order
 * position of each other group together. Clusters without
 * MIN_NUMERIC_ROWS numeric rows are dropped by the scorer.
 */
function clusterRows(
  rows: Row[],
  gaps: number[],
  medianGap: number,
  numericColumn: { x0: number; x1: number } | null,
  extent: { left: number; right: number }
): Cluster[] {
  if (rows.length === 0) return [];

  const clusters: Cluster[] = [];
  let current: Cluster = { numericRows: [], textRows: [], leading: -1 };

  const push = (rowIndex: number) => {
    if (rows[rowIndex].hasNumeric) current.numericRows.push(rowIndex);
    else current.textRows.push(rowIndex);
  };

  push(0);
  for (let i = 1; i < rows.length; i++) {
    let sameCluster: boolean;
    if (gaps.length > 0 && medianGap > 0) {
      sameCluster = gaps[i - 1] <= medianGap * GAP_BREAK_FACTOR;
    } else {
      // No geometry: adjacent rows only.
      sameCluster = true;
    }

    if (!sameCluster) {
      clusters.push(current);
      current = { numericRows: [], textRows: [], leading: -1 };
    }
    push(i);
  }
  clusters.push(current);

  // Drop clusters without a repeated numeric structure.
  const kept = clusters.filter(
    (cluster) => cluster.numericRows.length >= MIN_NUMERIC_ROWS
  );

  // Classify leading text rows (above the first numeric row): a lone text
  // row is indistinguishable from a column header, so it is dropped unless
  // the cluster repeats a text/number pattern internally (multi-line item
  // name). Without that pattern, a one-item name is accepted only when
  // geometry proves it: near the item-row rhythm and clear of the numeric
  // column (a header would span it).
  for (const cluster of kept) {
    const firstNumeric = cluster.numericRows[0];
    const lastNumeric = cluster.numericRows[cluster.numericRows.length - 1];

    let internalTextRows = 0;
    for (let i = firstNumeric + 1; i < lastNumeric; i++) {
      if (!rows[i].hasNumeric) internalTextRows++;
    }

    if (firstNumeric > 0 && !rows[firstNumeric - 1].hasNumeric) {
      const leadingGap = gaps.length > 0 ? gaps[firstNumeric - 1] : 0;
      if (internalTextRows >= 1) {
        // Repeated text/number pattern: normal leading-gap check.
        const tooFar =
          medianGap > 0 && leadingGap > medianGap * LEADING_GAP_FACTOR;
        if (!tooFar) cluster.leading = firstNumeric - 1;
      } else if (
        loneLeadingRowIsName(
          rows[firstNumeric - 1],
          leadingGap,
          medianGap,
          gaps,
          rows,
          numericColumn,
          extent
        )
      ) {
        cluster.leading = firstNumeric - 1;
      }
    }

    // Trailing text rows (below the last numeric row) are footer-like and
    // never part of the item region; interior text rows stay in textRows.
    cluster.textRows = cluster.textRows.filter(
      (i) => i > firstNumeric && i < lastNumeric
    );
  }

  return kept;
}

/**
 * Scores a cluster: repetition of numeric rows, horizontal alignment to the
 * numeric column, interior text rows (multi-line item names) and vertical
 * regularity. Regions without MIN_NUMERIC_ROWS numeric rows score
 * -Infinity (not item-like).
 */
function scoreCluster(
  cluster: Cluster,
  rows: Row[],
  gaps: number[],
  medianGap: number,
  numericColumn: { x0: number; x1: number } | null,
  extent: { left: number; right: number }
): number {
  if (cluster.numericRows.length < MIN_NUMERIC_ROWS) return -Infinity;

  let score = 0;

  for (const rowIndex of cluster.numericRows) {
    const row = rows[rowIndex];
    score += 1; // base: a numeric row

    // Horizontal geometry: numeric tokens aligned to the numeric column.
    if (numericColumn && extent.right > extent.left) {
      for (const line of row.lines) {
        let aligned = false;
        for (const word of line.elements ?? []) {
          if (!isNumericToken(word.text)) continue;
          const rel = (word.frame.x - extent.left) / (extent.right - extent.left);
          if (rel >= numericColumn.x0 - COLUMN_TOLERANCE && rel <= numericColumn.x1 + COLUMN_TOLERANCE) {
            aligned = true;
            break;
          }
        }
        if (aligned) {
          score += 0.35;
          break;
        }
      }
    }
  }

  // Interior text rows between numeric rows are multi-line item names
  // (proximity evidence). The leading text row also counts when the cluster
  // repeats a text/number pattern (see clusterRows).
  score += cluster.textRows.length * 0.25;
  if (cluster.leading >= 0) score += 0.25;

  // Vertical regularity: repeated item rows have similar gaps. Uses the
  // spans between consecutive numeric rows; a gap far above the median
  // (but below the break factor) is a soft penalty, not a hard rule.
  const sortedNumeric = [...cluster.numericRows].sort((a, b) => a - b);
  const rowGaps: number[] = [];
  for (let k = 1; k < sortedNumeric.length; k++) {
    const span = gaps.length > 0
      ? spanGaps(gaps, sortedNumeric[k - 1], sortedNumeric[k])
      : 0;
    rowGaps.push(span);
    if (medianGap > 0 && span > medianGap * LARGE_GAP_FACTOR) {
      score -= 0.15;
    }
  }

  if (rowGaps.length > 1) {
    const mean = rowGaps.reduce((a, b) => a + b, 0) / rowGaps.length;
    if (mean > 0) {
      const variance =
        rowGaps.reduce((a, b) => a + (b - mean) ** 2, 0) / rowGaps.length;
      const deviation = Math.sqrt(variance) / mean;
      score += 0.25 * (1 - clamp(deviation, 0, 1));
    }
  }

  return score;
}

/**
 * Maps a cluster to inclusive line-index boundaries (reading order). The
 * leading text row (when set) is included only when it is part of the
 * repeated item pattern, never as a lone header.
 */
function clusterLineBounds(
  cluster: Cluster,
  rows: Row[],
  lines: OcrLine[]
): { start: number; end: number } {
  const indexes = [
    ...cluster.numericRows,
    ...cluster.textRows,
    ...(cluster.leading >= 0 ? [cluster.leading] : []),
  ];
  let start = Infinity;
  let end = -Infinity;
  for (const rowIndex of indexes) {
    for (const line of rows[rowIndex].lines) {
      const lineIndex = lines.indexOf(line);
      start = Math.min(start, lineIndex);
      end = Math.max(end, lineIndex);
    }
  }
  return { start, end };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Identifies the most likely item section of a receipt: the vertical region
 * where repeated text/numeric structure (prices, quantities, amounts)
 * indicates purchased items.
 *
 * Pure and language-agnostic: no keyword dictionaries, no script
 * assumptions, no fixed coordinates or vertical percentages. Input lines
 * must be in original reading order and are never modified or discarded.
 */
export function detectItemSection(lines: OcrLine[]): ItemSection {
  if (lines.length === 0) {
    return {
      region: null,
      includedLines: [],
      excludedLines: [],
      alternatives: [],
      confidence: 0,
      diagnostics: {
        hasGeometry: false,
        hasWords: false,
        numericLineCount: 0,
        adjacentTextCount: 0,
        medianLineGap: 0,
        hasAlignedNumericColumn: false,
        candidateCount: 0,
        ambiguous: false,
      },
    };
  }

  // Geometry is optional: when every line carries a usable frame we can use
  // horizontal/vertical structure; otherwise fall back to reading order.
  const withGeometry = lines.every(
    (line) =>
      line.frame &&
      Number.isFinite(line.frame.x) &&
      Number.isFinite(line.frame.y) &&
      line.frame.width > 0 &&
      line.frame.height > 0
  );

  const hasWords = lines.some(
    (line) => line.elements && line.elements.length > 0
  );

  const extent = withGeometry ? horizontalExtent(lines) : { left: 0, right: 0 };

  // 1. Group lines into visual rows and compute vertical gaps.
  const rows = groupIntoRows(lines, withGeometry);
  const gaps: number[] = [];
  if (withGeometry) {
    for (let i = 1; i < rows.length; i++) {
      gaps.push(Math.max(0, rows[i].top - rows[i - 1].bottom));
    }
  }

  // The row rhythm that matters for item detection is the one between
  // numeric rows: the most frequent (mode) gap is the item-row spacing,
  // robust against header/footer gaps and irregular item spacing. Header
  // and footer gaps must not inflate the rhythm, or section breaks would
  // go unnoticed. Falls back to all row gaps when there are too few
  // numeric rows to sample.
  const numericGaps = gaps.filter(
    (_, i) => rows[i].hasNumeric || rows[i + 1]?.hasNumeric
  );
  const medianGap =
    numericGaps.length >= 2 ? mode(numericGaps) : mode(gaps);

  // 2. Detect a recurring numeric column (relative coordinates).
  const numericColumn = withGeometry
    ? detectNumericColumn(rows, extent)
    : null;

  // 3. Diagnostics.
  const numericLineCount = lines.filter((line) => {
    const kind = classifyLineKind(line.text);
    return kind === 'numeric' || kind === 'mixed';
  }).length;

  let adjacentTextCount = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].hasNumeric) continue;
    const prev = rows[i - 1];
    const next = rows[i + 1];
    if ((prev && prev.hasNumeric) || (next && next.hasNumeric)) {
      adjacentTextCount++;
    }
  }

  const diagnostics: SectionDiagnostics = {
    hasGeometry: withGeometry,
    hasWords,
    numericLineCount,
    adjacentTextCount,
    medianLineGap: medianGap,
    hasAlignedNumericColumn: numericColumn !== null,
    candidateCount: 0,
    ambiguous: false,
  };

  // 4. Cluster rows into candidate regions.
  // Break rows into groups on large gaps, then keep groups containing
  // numeric rows. A cluster may start on a text row (multi-line item
  // name above the numbers) — but only when the gap to the first numeric
  // row is small (LEADING_GAP_FACTOR), not a header gap.
  const rawGroups = clusterRows(rows, gaps, medianGap, numericColumn, extent);
  const clusters = rawGroups.filter((cluster) => cluster.numericRows.length > 0);

  const scored = clusters
    .map((cluster) => ({
      cluster,
      score: scoreCluster(
        cluster,
        rows,
        gaps,
        medianGap,
        numericColumn,
        extent
      ),
    }))
    .filter((entry) => entry.score !== -Infinity);

  diagnostics.candidateCount = scored.length;

  if (scored.length === 0) {
    return {
      region: null,
      includedLines: [],
      excludedLines: [...lines],
      alternatives: [],
      confidence: 0,
      diagnostics,
    };
  }

  // 5. Select the best candidate; expose ambiguity when a close competitor
  //    exists (score within AMBIGUITY_RATIO of the best).
  scored.sort((a, b) => b.score - a.score);
  const best = scored[0];
  const runnerUp = scored[1];
  const ambiguous =
    runnerUp !== undefined &&
    best.score > 0 &&
    runnerUp.score >= best.score * AMBIGUITY_RATIO;
  diagnostics.ambiguous = ambiguous;

  const toCandidate = (entry: typeof best): SectionCandidate => {
    const { start, end } = clusterLineBounds(entry.cluster, rows, lines);
    let frame: OcrFrame | undefined;
    if (withGeometry) {
      const included = lines.slice(start, end + 1);
      const x0 = Math.min(...included.map((l) => l.frame.x));
      const y0 = Math.min(...included.map((l) => l.frame.y));
      const x1 = Math.max(...included.map((l) => l.frame.x + l.frame.width));
      const y1 = Math.max(...included.map((l) => l.frame.y + l.frame.height));
      frame = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    }
    return { startIndex: start, endIndex: end, frame, score: entry.score };
  };

  const region = toCandidate(best);
  const includedLines = lines.slice(region.startIndex, region.endIndex + 1);
  const excludedLines = lines.filter(
    (_, i) => i < region.startIndex || i > region.endIndex
  );
  const alternatives = ambiguous
    ? scored.slice(1).map(toCandidate)
    : [];

  // 6. Confidence: combine repetition, numeric density, column alignment,
  //    geometry and ambiguity. Weak or ambiguous evidence lowers it.
  const numericRows = best.cluster.numericRows.length;
  const regionRows = numericRows + best.cluster.textRows.length;
  const totalRows = rows.length;

  let confidence = 0;
  // Coverage: fraction of the receipt's rows that are item-like.
  confidence += 0.35 * clamp(regionRows / totalRows, 0, 1);
  // Numeric density inside the region.
  confidence += 0.3 * (numericRows / regionRows);
  // Repetition: multiple item-like rows reinforce the decision.
  confidence += 0.15 * clamp((numericRows - 1) / 3, 0, 1);
  // Geometry bonuses: relative coordinates make layout conclusions reliable.
  if (withGeometry) confidence += 0.1;
  if (numericColumn) confidence += 0.1;
  // Penalize ambiguity and missing geometry.
  if (ambiguous) confidence *= 0.6;
  if (!withGeometry) confidence *= 0.75;
  confidence = clamp(confidence, 0, 1);

  return {
    region,
    includedLines,
    excludedLines,
    alternatives,
    confidence,
    diagnostics,
  };
}
