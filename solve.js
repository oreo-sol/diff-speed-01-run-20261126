// solve.js — a faster drop-in for makefun-diff 1.0.0.
//
// The same answer on every input: the common line prefix is kept, then the
// common suffix of what is left, and between them Myers's greedy search with
// make.fun's own rule — on each diagonal the path reaching furthest into the
// old text, the deletion when a deletion and an insertion reach the same
// point, never past either text's end, no edge diagonal pruned, every run of
// equal lines followed as far as it goes; the first path to reach both ends
// is the script — and the patch is built from that script exactly as
// makefun-diff 1.0.0 builds it (3 kept lines of context, runs at most 6 kept
// lines apart sharing a hunk, a line with no newline written with one and
// followed by "%").
//
// What is faster here is the search itself, not the rule. The reference
// keeps one path object per diagonal per edit distance, each with its own
// linked list of components, so a case with an edit distance near 4,000
// allocates on the order of sixteen million small objects. This module keeps
// the same search in flat typed arrays instead: one Int32Array row per edit
// distance d, diagonal k at slot k + d, holding the furthest old-line index
// reached on that diagonal after d edits (plus 2, 0 where the search never
// reached), and the script is recovered by walking those rows back from the
// end. Lines are interned to small integers first, so the search compares
// integers, never strings. Nothing else about the rule changes: every per-cell decision below is the reference's own, read off
// its vendor/makefun-diff/index.js.
//
// Dependency-free, ES module, no network, no environment, no secrets: the
// whole entry is this file plus main.ts.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A text's parts, cut after every "\n": the trailing empty part of a text ending in "\n" is no line. */
function tokenize(text) {
  const parts = text.split('\n');
  if (parts[parts.length - 1] === '') parts.length = parts.length - 1;
  return parts;
}

/**
 * Intern the two texts' line parts to small integers, one id per distinct
 * line. A part is interned as it stands — the "\n" is never glued back on
 * here — except a text's last line when it ends with no newline, which takes
 * an id of its own (a second map, one counter for both), so a bare last line
 * never equals a line of the same words that ends in "\n".
 */
function intern(aParts, bParts, aEndsNL, bEndsNL) {
  const ids = new Map();
  const bareIds = new Map();
  const a = new Int32Array(aParts.length);
  const b = new Int32Array(bParts.length);
  let next = 0;
  const idOf = (map, s) => {
    let id = map.get(s);
    if (id === undefined) { id = next++; map.set(s, id); }
    return id;
  };
  for (let i = 0; i < aParts.length; i++) {
    a[i] = idOf(i === aParts.length - 1 && !aEndsNL ? bareIds : ids, aParts[i]);
  }
  for (let i = 0; i < bParts.length; i++) {
    b[i] = idOf(i === bParts.length - 1 && !bEndsNL ? bareIds : ids, bParts[i]);
  }
  return [a, b];
}

/** A line as the patch writes it: its op, the part, a newline, and "%" on a line of its own when it had none. */
function written(op, part, hasNL) {
  return hasNL ? `${op}${part}\n` : `${op}${part}\n%\n`;
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aParts = tokenize(input.old);
  const bParts = tokenize(input.new);
  const n = aParts.length;
  const m = bParts.length;
  const aEndsNL = input.old.endsWith('\n');
  const bEndsNL = input.new.endsWith('\n');
  const [a, b] = intern(aParts, bParts, aEndsNL, bEndsNL);
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const middle = myersRuns(a, b, prefix, n - suffix, prefix, m - suffix);
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  for (const r of middle) runs.push(r);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });
  return buildPatch(aParts, bParts, aEndsNL, bEndsNL, runs, n, m);
}

// ---------------------------------------------------------------- Myers's search (the reference's rule, in flat arrays)

/**
 * The runs of the edit script of a[alo..ahi) into b[blo..bhi): [{ kind, count }], in order.
 * One row per edit distance d: row d is an Int32Array of 2d + 1 slots,
 * diagonal k at slot k + d, holding the furthest old index reached on that
 * diagonal after d edits (and its snake), plus 2 — 0 where the search never
 * reached, since an index is never below -1, so no row needs filling. Rows
 * are kept, not copied: a case with edit distance D costs (D+1)^2 slots in
 * all, allocated a row at a time.
 */
function myersRuns(a, b, alo, ahi, blo, bhi) {
  const n = ahi - alo;
  const m = bhi - blo;
  if (n === 0) return m === 0 ? [] : [{ kind: INSERT, count: m }];
  if (m === 0) return [{ kind: DELETE, count: n }];

  const rows = [];
  const row0 = new Int32Array(1);

  // d = 0: the snake from (-1, -1) along diagonal 0.
  let x = -1;
  while (x + 1 < n && x + 1 < m && a[alo + x + 1] === b[blo + x + 1]) x++;
  row0[0] = x + 2;
  rows.push(row0);
  if (x === n - 1 && x === m - 1) return [];
  let D = -1;
  let kD = 0;
  for (let d = 1; ; d++) {
    const prev = rows[d - 1];
    const curRow = new Int32Array(2 * d + 1);
    rows.push(curRow);
    // Diagonal k reads its parents at prev[k + d - 2] (k - 1) and
    // prev[k + d] (k + 1); each index climbs by 2 as k climbs by 2, and this
    // row's own by 2 as well. Rolling parent: the insertion parent of cell k
    // is the deletion parent of cell k + 2, so one read serves two cells.
    let vDel = 0; // no deletion parent on the first diagonal
    let iIns = 0;
    let iCur = 0;
    let done = false;
    for (let k = -d; k <= d; k += 2) {
      // The parents: 0 (unreached) where the diagonal is out of the previous row's range.
      const vIns = k < d ? prev[iIns] : 0;
      const pDel = vDel - 2;
      const pIns = vIns - 2;
      // The reference's own gates: a deletion needs an old line left to delete,
      // an insertion a new line left to insert; a diagonal neither parent can
      // reach stays unreached.
      const canDel = pDel !== -2 && pDel + 1 < n;
      const canIns = pIns !== -2 && pIns - k < m;
      if (!canDel && !canIns) {
        curRow[iCur] = 0;
      } else {
        // The deletion when it reaches at least as far into the old text.
        let xx = canDel && (!canIns || pDel + 1 >= pIns) ? pDel + 1 : pIns;
        let y = xx - k;
        // The snake: every line equal in both, as far as it goes.
        while (xx + 1 < n && y + 1 < m && a[alo + xx + 1] === b[blo + y + 1]) { xx++; y++; }
        curRow[iCur] = xx + 2;
        if (xx === n - 1 && y === m - 1) { D = d; kD = k; done = true; break; }
      }
      vDel = vIns;
      iIns += 2;
      iCur += 2;
    }
    if (done) break;
  }

  // Walk the rows back from (D, kD): each step replays the forward rule to
  // find the step the search took, and the snake between that step's landing
  // and this cell is a kept run.
  const rev = [];
  let k = kD;
  x = n - 1;
  for (let d = D; d > 0; d--) {
    const prev = rows[d - 1];
    const pDel = k > -d ? prev[k + d - 2] - 2 : -2;
    const pIns = k < d ? prev[k + d] - 2 : -2;
    const canDel = pDel !== -2 && pDel + 1 < n;
    const canIns = pIns !== -2 && pIns - k < m;
    let px;
    let kind;
    if (canDel && (!canIns || pDel + 1 >= pIns)) {
      px = pDel + 1; // a deletion lands one old line past its parent
      kind = DELETE;
    } else {
      px = pIns; // an insertion leaves the old line where its parent left it
      kind = INSERT;
    }
    const keep = x - px;
    if (keep > 0) rev.push({ kind: KEEP, count: keep });
    rev.push({ kind, count: 1 });
    if (kind === DELETE) { k = k - 1; x = pDel; }
    else { k = k + 1; x = pIns; }
  }
  const x0 = rows[0][0] - 2;
  if (x0 >= 0) rev.push({ kind: KEEP, count: x0 + 1 });
  // Reverse, merging runs of one kind that touch.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

// ---------------------------------------------------------------- the patch

/** The patch string for the full texts, from the script's runs in order. */
function buildPatch(a, b, aEndsNL, bEndsNL, runs, n, m) {
  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.at(-1);
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.at(-1);
    const prev = h?.at(-1);
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h.at(-1);
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', a[at], at < n - 1 || aEndsNL));
      for (let i = 0; i < c.dels; i++) out.push(written('-', a[c.o + i], c.o + i < n - 1 || aEndsNL));
      for (let i = 0; i < c.ins; i++) out.push(written('+', b[c.p + i], c.p + i < m - 1 || bEndsNL));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', a[at], at < n - 1 || aEndsNL));
  }
  return out.join('');
}
