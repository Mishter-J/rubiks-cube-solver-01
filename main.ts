// Rubik's Cube solver for make.fun program/v1.
//
// Method: Kociemba-style two-phase search written from the cube's geometry.
// Face turns are derived by rotating sticker coordinates in 3D, cubie moves
// are read off those rotations, and every coordinate move table and pruning
// table is generated at startup from the cubie moves. Phase 1 drives corner
// twist, edge flip and the UD-slice edges into the <U,D,R2,L2,F2,B2>
// subgroup; phase 2 finishes inside that subgroup. The search enumerates
// phase-1 solutions of increasing length and keeps the shortest total found
// within a fixed node budget (work-counted, never clock-counted, so two runs
// write identical bytes).

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const FACES = ['U', 'R', 'F', 'D', 'L', 'B'];
const OPP = [3, 4, 5, 0, 1, 2];
const NODE_BUDGET_PER_CUBE = 20000000;
const BUDGET_HIT = { budget: true };

// ---------- sticker geometry ----------
// Coordinates: x toward R, y toward U, z toward F, each in {-1, 0, 1}.
// Facelet order is U, R, F, D, L, B, nine stickers per face, row by row as
// the face is seen from outside (F at the bottom of U's picture, F at the
// top of D's picture).
function buildStickers() {
  const out = [];
  const push = (x, y, z, nx, ny, nz) => out.push({ p: [x, y, z], n: [nx, ny, nz] });
  for (const z of [-1, 0, 1]) for (const x of [-1, 0, 1]) push(x, 1, z, 0, 1, 0);
  for (const y of [1, 0, -1]) for (const z of [1, 0, -1]) push(1, y, z, 1, 0, 0);
  for (const y of [1, 0, -1]) for (const x of [-1, 0, 1]) push(x, y, 1, 0, 0, 1);
  for (const z of [1, 0, -1]) for (const x of [-1, 0, 1]) push(x, -1, z, 0, -1, 0);
  for (const y of [1, 0, -1]) for (const z of [-1, 0, 1]) push(-1, y, z, -1, 0, 0);
  for (const y of [1, 0, -1]) for (const x of [1, 0, -1]) push(x, y, -1, 0, 0, -1);
  return out;
}

const STICKERS = buildStickers();
const STICKER_INDEX = new Map(STICKERS.map((s, i) => [s.p.join(',') + '|' + s.n.join(','), i]));

function stickerAt(p, n) {
  return STICKER_INDEX.get(p.join(',') + '|' + n.join(','));
}

// Clockwise quarter turn of a face, seen looking at that face from outside.
// Each formula rotates the two coordinates spanning the face's plane.
function rotateVec(face, v) {
  const x = v[0], y = v[1], z = v[2];
  if (face === 0) return [-z, y, x];
  if (face === 1) return [x, z, -y];
  if (face === 2) return [y, -x, z];
  if (face === 3) return [z, y, -x];
  if (face === 4) return [x, -z, y];
  return [-y, x, z];
}

function inLayer(face, p) {
  if (face === 0) return p[1] === 1;
  if (face === 1) return p[0] === 1;
  if (face === 2) return p[2] === 1;
  if (face === 3) return p[1] === -1;
  if (face === 4) return p[0] === -1;
  return p[2] === -1;
}

// perm[dest] = src for one clockwise quarter turn of `face`.
function faceletPerm(face) {
  const perm = new Array(54);
  for (let src = 0; src < 54; src++) {
    const s = STICKERS[src];
    let dest = src;
    if (inLayer(face, s.p)) dest = stickerAt(rotateVec(face, s.p), rotateVec(face, s.n));
    perm[dest] = src;
  }
  return perm;
}

const SOLVED_FACELETS = FACES.map((f) => f.repeat(9)).join('');

// ---------- cubie model ----------
// Corner order URF UFL ULB UBR DFR DLF DBL DRB; edge order
// UR UF UL UB DR DF DL DB FR FL BL BR. Each entry lists the position's
// sticker normals starting with the primary direction (U/D for corners and
// UD edges, F/B for slice edges), then clockwise around the position.
const CORNER_DEFS = [
  { p: [1, 1, 1], n: [[0, 1, 0], [1, 0, 0], [0, 0, 1]] },
  { p: [-1, 1, 1], n: [[0, 1, 0], [0, 0, 1], [-1, 0, 0]] },
  { p: [-1, 1, -1], n: [[0, 1, 0], [-1, 0, 0], [0, 0, -1]] },
  { p: [1, 1, -1], n: [[0, 1, 0], [0, 0, -1], [1, 0, 0]] },
  { p: [1, -1, 1], n: [[0, -1, 0], [0, 0, 1], [1, 0, 0]] },
  { p: [-1, -1, 1], n: [[0, -1, 0], [-1, 0, 0], [0, 0, 1]] },
  { p: [-1, -1, -1], n: [[0, -1, 0], [0, 0, -1], [-1, 0, 0]] },
  { p: [1, -1, -1], n: [[0, -1, 0], [1, 0, 0], [0, 0, -1]] },
];
const EDGE_DEFS = [
  { p: [1, 1, 0], n: [[0, 1, 0], [1, 0, 0]] },
  { p: [0, 1, 1], n: [[0, 1, 0], [0, 0, 1]] },
  { p: [-1, 1, 0], n: [[0, 1, 0], [-1, 0, 0]] },
  { p: [0, 1, -1], n: [[0, 1, 0], [0, 0, -1]] },
  { p: [1, -1, 0], n: [[0, -1, 0], [1, 0, 0]] },
  { p: [0, -1, 1], n: [[0, -1, 0], [0, 0, 1]] },
  { p: [-1, -1, 0], n: [[0, -1, 0], [-1, 0, 0]] },
  { p: [0, -1, -1], n: [[0, -1, 0], [0, 0, -1]] },
  { p: [1, 0, 1], n: [[0, 0, 1], [1, 0, 0]] },
  { p: [-1, 0, 1], n: [[0, 0, 1], [-1, 0, 0]] },
  { p: [-1, 0, -1], n: [[0, 0, -1], [-1, 0, 0]] },
  { p: [1, 0, -1], n: [[0, 0, -1], [1, 0, 0]] },
];

function normalLetter(n) {
  if (n[1] === 1) return 'U';
  if (n[1] === -1) return 'D';
  if (n[0] === 1) return 'R';
  if (n[0] === -1) return 'L';
  if (n[2] === 1) return 'F';
  return 'B';
}

const CORNER_FACELETS = CORNER_DEFS.map((d) => d.n.map((n) => stickerAt(d.p, n)));
const EDGE_FACELETS = EDGE_DEFS.map((d) => d.n.map((n) => stickerAt(d.p, n)));
const CORNER_COLORS = CORNER_DEFS.map((d) => d.n.map(normalLetter).join(''));
const EDGE_COLORS = EDGE_DEFS.map((d) => d.n.map(normalLetter).join(''));

function parseCube(text) {
  const s = String(text).replace(/\s+/g, '');
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  const seenC = new Set(), seenE = new Set();
  for (let i = 0; i < 8; i++) {
    const letters = CORNER_FACELETS[i].map((idx) => s[idx]);
    let ori = -1;
    for (let k = 0; k < 3; k++) if (letters[k] === 'U' || letters[k] === 'D') ori = k;
    if (ori < 0) return null;
    let found = -1;
    for (let j = 0; j < 8; j++) {
      const cc = CORNER_COLORS[j];
      if (cc[0] === letters[ori] && cc[1] === letters[(ori + 1) % 3] && cc[2] === letters[(ori + 2) % 3]) found = j;
    }
    if (found < 0 || seenC.has(found)) return null;
    seenC.add(found);
    cp[i] = found;
    co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELETS[i][0]], b = s[EDGE_FACELETS[i][1]];
    let found = -1, ori = 0;
    for (let j = 0; j < 12; j++) {
      if (EDGE_COLORS[j] === a + b) { found = j; ori = 0; }
      if (EDGE_COLORS[j] === b + a) { found = j; ori = 1; }
    }
    if (found < 0 || seenE.has(found)) return null;
    seenE.add(found);
    ep[i] = found;
    eo[i] = ori;
  }
  return { cp, co, ep, eo };
}

function identityCubie() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function applyCubieMove(state, mv) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = mv.cp[to];
    cp[to] = state.cp[from];
    co[to] = (state.co[from] + mv.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = mv.ep[to];
    ep[to] = state.ep[from];
    eo[to] = (state.eo[from] + mv.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 HTM moves: index = face * 3 + power (0 clockwise, 1 half, 2 counter).
const MOVES = (() => {
  const basic = [];
  for (let face = 0; face < 6; face++) {
    const perm = faceletPerm(face);
    let moved = '';
    for (let i = 0; i < 54; i++) moved += SOLVED_FACELETS[perm[i]];
    basic.push(parseCube(moved));
  }
  const moves = [];
  for (let face = 0; face < 6; face++) {
    let state = identityCubie();
    for (let power = 0; power < 3; power++) {
      state = applyCubieMove(state, basic[face]);
      moves.push(state);
    }
  }
  return moves;
})();

function moveName(m) {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

function isSolvedCubie(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

function applyMoves(cubie, moves) {
  let state = { cp: cubie.cp.slice(), co: cubie.co.slice(), ep: cubie.ep.slice(), eo: cubie.eo.slice() };
  for (const m of moves) state = applyCubieMove(state, MOVES[m]);
  return state;
}

// ---------- coordinates ----------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM = (() => {
  const c = Array.from({ length: 13 }, () => new Array(13).fill(0));
  for (let n = 0; n <= 12; n++) {
    c[n][0] = 1;
    for (let k = 1; k <= n; k++) c[n][k] = c[n - 1][k - 1] + c[n - 1][k];
  }
  return c;
})();

function twistRank(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistUnrank(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
function flipRank(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipUnrank(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; f = (f / 2) | 0; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
function sliceRank(ep) {
  const p = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) p.push(i);
  return BINOM[p[0]][1] + BINOM[p[1]][2] + BINOM[p[2]][3] + BINOM[p[3]][4];
}
function sliceUnrank(r) {
  const p = [0, 0, 0, 0];
  let hi = 11;
  for (let k = 4; k >= 1; k--) {
    let n = hi;
    while (BINOM[n][k] > r) n--;
    p[k - 1] = n;
    r -= BINOM[n][k];
    hi = n - 1;
  }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[p[i]] = 8 + i;
  let next = 0;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = next++;
  return ep;
}
const SLICE_GOAL = 494;

function permRank(arr) {
  const n = arr.length;
  let rank = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    rank += smaller * FACT[n - 1 - i];
  }
  return rank;
}
function permUnrank(rank, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const arr = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (rank / f) | 0;
    rank -= idx * f;
    arr[i] = avail.splice(idx, 1)[0];
  }
  return arr;
}

// ---------- tables ----------
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

function bfsPrune(nA, nB, moveA, moveB, nMoves, goalA, goalB) {
  const dist = new Uint8Array(nA * nB).fill(255);
  const queue = new Int32Array(nA * nB);
  let head = 0, tail = 0;
  const start = goalA * nB + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    const a = (cur / nB) | 0;
    const b = cur - a * nB;
    const aBase = a * nMoves, bBase = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const idx = moveA[aBase + m] * nB + moveB[bBase + m];
      if (dist[idx] === 255) {
        dist[idx] = d;
        queue[tail++] = idx;
      }
    }
  }
  return dist;
}

function buildTables() {
  const twistMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistUnrank(t);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const next = new Array(8);
      for (let to = 0; to < 8; to++) next[to] = (co[mv.cp[to]] + mv.co[to]) % 3;
      twistMove[t * 18 + m] = twistRank(next);
    }
  }
  const flipMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipUnrank(f);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = (eo[mv.ep[to]] + mv.eo[to]) % 2;
      flipMove[f * 18 + m] = flipRank(next);
    }
  }
  const sliceMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = sliceUnrank(s);
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m];
      const next = new Array(12);
      for (let to = 0; to < 12; to++) next[to] = ep[mv.ep[to]];
      sliceMove[s * 18 + m] = sliceRank(next);
    }
  }
  const cornerMove = new Uint16Array(40320 * 10);
  const udEdgeMove = new Uint16Array(40320 * 10);
  for (let r = 0; r < 40320; r++) {
    const cp = permUnrank(r, 8);
    const ud = permUnrank(r, 8);
    const epFull = ud.concat([8, 9, 10, 11]);
    for (let pm = 0; pm < 10; pm++) {
      const mv = MOVES[P2_MOVES[pm]];
      const nextCp = new Array(8);
      for (let to = 0; to < 8; to++) nextCp[to] = cp[mv.cp[to]];
      cornerMove[r * 10 + pm] = permRank(nextCp);
      const nextEp = new Array(12);
      for (let to = 0; to < 12; to++) nextEp[to] = epFull[mv.ep[to]];
      udEdgeMove[r * 10 + pm] = permRank(nextEp.slice(0, 8));
    }
  }
  const slicePermMove = new Uint16Array(24 * 10);
  for (let r = 0; r < 24; r++) {
    const sp = permUnrank(r, 4);
    const epFull = [0, 1, 2, 3, 4, 5, 6, 7].concat(sp.map((v) => v + 8));
    for (let pm = 0; pm < 10; pm++) {
      const mv = MOVES[P2_MOVES[pm]];
      const nextEp = new Array(12);
      for (let to = 0; to < 12; to++) nextEp[to] = epFull[mv.ep[to]];
      slicePermMove[r * 10 + pm] = permRank(nextEp.slice(8).map((v) => v - 8));
    }
  }
  const pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, 18, 0, SLICE_GOAL);
  const pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, 18, 0, SLICE_GOAL);
  const pruneCS = bfsPrune(40320, 24, cornerMove, slicePermMove, 10, 0, 0);
  const pruneES = bfsPrune(40320, 24, udEdgeMove, slicePermMove, 10, 0, 0);
  return { twistMove, flipMove, sliceMove, cornerMove, udEdgeMove, slicePermMove, pruneTS, pruneFS, pruneCS, pruneES };
}

let TABLES = null;
function ensureTables() {
  if (!TABLES) TABLES = buildTables();
  return TABLES;
}

// ---------- search ----------
function allowedFace(face, prev) {
  if (face === prev) return false;
  if (prev >= 0 && face === OPP[prev] && face < prev) return false;
  return true;
}

function simplifyMoves(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const quarters = (m % 3) + 1;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const last = out.pop();
      const sum = ((last % 3) + 1 + quarters) % 4;
      if (sum !== 0) out.push(face * 3 + (sum - 1));
    } else {
      out.push(m);
    }
  }
  return out;
}

function solveCube(cubie, nodeBudget) {
  const T = ensureTables();
  if (isSolvedCubie(cubie)) return [];
  const S = { nodes: 0, budget: nodeBudget, best: null, bestLen: 100 };

  function h1(t, f, s) {
    const a = T.pruneTS[t * 495 + s];
    const b = T.pruneFS[f * 495 + s];
    return a > b ? a : b;
  }
  function h2(c, e, sp) {
    const a = T.pruneCS[c * 24 + sp];
    const b = T.pruneES[e * 24 + sp];
    return a > b ? a : b;
  }

  function dfs2(c, e, sp, depth, bound, prev, stack) {
    S.nodes++;
    if (S.nodes > S.budget) throw BUDGET_HIT;
    if (depth + h2(c, e, sp) > bound) return false;
    if (c === 0 && e === 0 && sp === 0) return true;
    if (depth === bound) return false;
    for (let pm = 0; pm < 10; pm++) {
      const mv = P2_MOVES[pm];
      const face = (mv / 3) | 0;
      if (!allowedFace(face, prev)) continue;
      stack.push(mv);
      const ok = dfs2(
        T.cornerMove[c * 10 + pm],
        T.udEdgeMove[e * 10 + pm],
        T.slicePermMove[sp * 10 + pm],
        depth + 1, bound, face, stack
      );
      if (ok) return true;
      stack.pop();
    }
    return false;
  }

  function phase2Solve(c, e, sp, maxDepth, prev) {
    const start = h2(c, e, sp);
    for (let bound = start; bound <= maxDepth; bound++) {
      const stack = [];
      if (dfs2(c, e, sp, 0, bound, prev, stack)) return stack.slice();
    }
    return null;
  }

  function processPhase1(stack) {
    const state = applyMoves(cubie, stack);
    const c = permRank(state.cp);
    const e = permRank(state.ep.slice(0, 8));
    const sp = permRank(state.ep.slice(8).map((v) => v - 8));
    if (stack.length + h2(c, e, sp) >= S.bestLen) return;
    const prev = stack.length > 0 ? ((stack[stack.length - 1] / 3) | 0) : -1;
    const sol2 = phase2Solve(c, e, sp, S.bestLen - stack.length - 1, prev);
    if (sol2) {
      const total = stack.length + sol2.length;
      if (total < S.bestLen) {
        S.bestLen = total;
        S.best = stack.concat(sol2);
      }
    }
  }

  function orderedChildren(t, f, s, prev) {
    const cand = [];
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!allowedFace(face, prev)) continue;
      const nt = T.twistMove[t * 18 + m];
      const nf = T.flipMove[f * 18 + m];
      const ns = T.sliceMove[s * 18 + m];
      cand.push([h1(nt, nf, ns), m, nt, nf, ns]);
    }
    cand.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    return cand;
  }

  function dfs1(t, f, s, depth, d1, prev, stack) {
    S.nodes++;
    if (S.nodes > S.budget) throw BUDGET_HIT;
    if (depth + h1(t, f, s) > d1) return;
    if (t === 0 && f === 0 && s === SLICE_GOAL) {
      if (depth === d1) processPhase1(stack);
      return;
    }
    if (depth === d1) return;
    for (let m = 0; m < 18; m++) {
      const face = (m / 3) | 0;
      if (!allowedFace(face, prev)) continue;
      stack.push(m);
      dfs1(T.twistMove[t * 18 + m], T.flipMove[f * 18 + m], T.sliceMove[s * 18 + m], depth + 1, d1, face, stack);
      stack.pop();
      if (S.bestLen <= 14) return;
    }
  }

  // Improvement pass: phase-1 prefixes may pass through the subgroup and
  // re-enter it later, and the best split can sit deeper than the phase-1
  // distance. This walk keeps every prefix that could still beat the best
  // total (depth + h1 < bestLen), tries phase 2 at each subgroup entry, and
  // expands past entries instead of stopping at the first one.
  function dfsImprove(t, f, s, depth, prev, stack) {
    S.nodes++;
    if (S.nodes > S.budget) throw BUDGET_HIT;
    if (depth + h1(t, f, s) >= S.bestLen) return;
    if (t === 0 && f === 0 && s === SLICE_GOAL) {
      processPhase1(stack);
      if (S.bestLen <= 14) return;
    }
    if (depth + 1 >= S.bestLen) return;
    for (const [, m, nt, nf, ns] of orderedChildren(t, f, s, prev)) {
      stack.push(m);
      dfsImprove(nt, nf, ns, depth + 1, (m / 3) | 0, stack);
      stack.pop();
      if (S.bestLen <= 14) return;
    }
  }

  function simpleSolve() {
    S.nodes = 0;
    S.budget = 100000000;
    const t0 = twistRank(cubie.co), f0 = flipRank(cubie.eo), s0 = sliceRank(cubie.ep);
    function first(t, f, s, depth, bound, prev, stack) {
      S.nodes++;
      if (S.nodes > S.budget) throw BUDGET_HIT;
      if (depth + h1(t, f, s) > bound) return false;
      if (t === 0 && f === 0 && s === SLICE_GOAL) return true;
      if (depth === bound) return false;
      for (let m = 0; m < 18; m++) {
        const face = (m / 3) | 0;
        if (!allowedFace(face, prev)) continue;
        stack.push(m);
        if (first(T.twistMove[t * 18 + m], T.flipMove[f * 18 + m], T.sliceMove[s * 18 + m], depth + 1, bound, face, stack)) return true;
        stack.pop();
      }
      return false;
    }
    let stack1 = [];
    for (let bound = h1(t0, f0, s0); bound <= 12; bound++) {
      stack1 = [];
      if (first(t0, f0, s0, 0, bound, -1, stack1)) break;
    }
    const state = applyMoves(cubie, stack1);
    const c = permRank(state.cp);
    const e = permRank(state.ep.slice(0, 8));
    const sp = permRank(state.ep.slice(8).map((v) => v - 8));
    const sol2 = phase2Solve(c, e, sp, 25, -1);
    return stack1.concat(sol2 || []);
  }

  const t0 = twistRank(cubie.co), f0 = flipRank(cubie.eo), s0 = sliceRank(cubie.ep);
  try {
    for (let d1 = h1(t0, f0, s0); d1 <= 12 && d1 < S.bestLen; d1++) {
      dfs1(t0, f0, s0, 0, d1, -1, []);
      if (S.bestLen <= 14) break;
    }
    if (S.bestLen > 14) dfsImprove(t0, f0, s0, 0, -1, []);
  } catch (err) {
    if (err !== BUDGET_HIT) throw err;
  }
  let best = S.best;
  if (!best || !isSolvedCubie(applyMoves(cubie, best))) best = simpleSolve();
  return simplifyMoves(best);
}

// ---------- program ----------
function main() {
  ensureTables();
  const inputRoot = process.env.MAKEFUN_INPUT_DIR || '/input';
  const outputRoot = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const ids = fs.readdirSync(inputRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  for (const id of ids) {
    let moves = [0];
    try {
      const text = fs.readFileSync(inputRoot + '/' + id + '/cube.txt', 'utf8');
      const cubie = parseCube(text);
      if (cubie) moves = solveCube(cubie, NODE_BUDGET_PER_CUBE);
    } catch (err) {
      moves = [0];
    }
    fs.mkdirSync(outputRoot + '/' + id, { recursive: true });
    const body = moves.map(moveName).join(' ');
    fs.writeFileSync(outputRoot + '/' + id + '/solution.txt', body.length > 0 ? body + '\n' : '');
  }
}

export { parseCube, solveCube, buildTables, moveName, applyMoves, isSolvedCubie };

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
