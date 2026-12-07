// Rubik's Cube solver — Kociemba two-phase search.
//
// Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> (zero
// corner twist, zero edge flip, all four slice edges in the slice). Phase 2
// finishes the solve inside that subgroup. The first solution found is then
// improved by enumerating further phase-1 prefixes and re-solving phase 2
// under a tighter length bound. Work is budgeted by a fixed node count per
// cube, never by the wall clock, so two runs of the same set write identical
// bytes. Solutions are counted in the half-turn metric (U, U2, U' = 1 move).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------ cubie model
// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB.
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR.
// A quarter turn of face f permutes slots and twists/flips the pieces it moves.
const CORNER_PERM = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CORNER_TWIST = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EDGE_PERM = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EDGE_FLIP = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet slots (U = 0..8, R = 9..17, F = 18..26, D = 27..35, L = 36..44, B = 45..53).
const CORNER_SLOTS = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_SLOTS = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_NAMES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_NAMES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cube = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solvedCube = (): Cube => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});

// One clockwise quarter turn of face f (0=U, 1=R, 2=F, 3=D, 4=L, 5=B).
function quarterTurn(c: Cube, f: number): Cube {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const j = CORNER_PERM[f][i];
    cp[i] = c.cp[j];
    co[i] = (c.co[j] + CORNER_TWIST[f][i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const j = EDGE_PERM[f][i];
    ep[i] = c.ep[j];
    eo[i] = (c.eo[j] + EDGE_FLIP[f][i]) & 1;
  }
  return { cp, co, ep, eo };
}

// Move m = face * 3 + (power - 1); power 1, 2, 3 = clockwise, half, counter.
function applyMove(c: Cube, m: number): Cube {
  const f = (m / 3) | 0;
  const p = (m % 3) + 1;
  let r = c;
  for (let i = 0; i < p; i++) r = quarterTurn(r, f);
  return r;
}

function parseFacelets(s: string): Cube | null {
  if (s.length !== 54) return null;
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    let ori = -1;
    for (let k = 0; k < 3; k++) {
      const col = s[CORNER_SLOTS[i][k]];
      if (col === 'U' || col === 'D') { ori = k; break; }
    }
    if (ori < 0) return null;
    const a = s[CORNER_SLOTS[i][(ori + 1) % 3]];
    const b = s[CORNER_SLOTS[i][(ori + 2) % 3]];
    let found = -1;
    for (let j = 0; j < 8; j++) {
      if (CORNER_NAMES[j][1] === a && CORNER_NAMES[j][2] === b) { found = j; break; }
    }
    if (found < 0) return null;
    c.cp[i] = found;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_SLOTS[i][0]], b = s[EDGE_SLOTS[i][1]];
    let found = -1;
    for (let j = 0; j < 12; j++) {
      if (EDGE_NAMES[j][0] === a && EDGE_NAMES[j][1] === b) { found = j; c.eo[i] = 0; break; }
      if (EDGE_NAMES[j][0] === b && EDGE_NAMES[j][1] === a) { found = j; c.eo[i] = 1; break; }
    }
    if (found < 0) return null;
    c.ep[i] = found;
  }
  return c;
}

const isSolved = (c: Cube): boolean =>
  c.cp.every((v, i) => v === i) && c.co.every((v) => v === 0) &&
  c.ep.every((v, i) => v === i) && c.eo.every((v) => v === 0);

// ------------------------------------------------------------ coordinates
const choose = (n: number, k: number): number => {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
};
const SLICE_HOME = 494; // slice edges (8..11) sitting in slots 8..11

const twistOf = (c: Cube): number => {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + c.co[i];
  return t;
};
const setTwist = (c: Cube, t: number): void => {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
};
const flipOf = (c: Cube): number => {
  let t = 0;
  for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i];
  return t;
};
const setFlip = (c: Cube, t: number): void => {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = t & 1; s += c.eo[i]; t >>= 1; }
  c.eo[11] = s & 1;
};
const sliceOf = (c: Cube): number => {
  let rank = 0, k = 0;
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) { k++; rank += choose(i, k); }
  }
  return rank;
};
const setSlice = (c: Cube, rank: number): void => {
  const pos: number[] = [];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (choose(p + 1, k) <= rank) p++;
    pos[k - 1] = p;
    rank -= choose(p, k);
  }
  const inSlice = new Set(pos);
  let sEdge = 8, uEdge = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = inSlice.has(i) ? sEdge++ : uEdge++;
};
const rankOf = (p: number[]): number => {
  let rank = 0;
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++;
    rank = rank * (p.length - i) + smaller;
  }
  return rank;
};
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const unrank = (rank: number, n: number, base: number): number[] => {
  const avail = Array.from({ length: n }, (_, i) => i + base);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = Math.floor(rank / f);
    rank -= d * f;
    out.push(avail.splice(d, 1)[0]);
  }
  return out;
};
const cornerPermOf = (c: Cube): number => rankOf(c.cp);
const udEdgePermOf = (c: Cube): number => rankOf(c.ep.slice(0, 8));
const slicePermOf = (c: Cube): number => rankOf(c.ep.slice(8, 12).map((v) => v - 8));

// ------------------------------------------------------------ move tables
function makeMoveTable(size: number, set: (c: Cube, v: number) => void, get: (c: Cube) => number): Int32Array {
  const table = new Int32Array(18 * size);
  for (let v = 0; v < size; v++) {
    const base = solvedCube();
    set(base, v);
    for (let m = 0; m < 18; m++) table[m * size + v] = get(applyMove(base, m));
  }
  return table;
}
const twistTable = makeMoveTable(2187, setTwist, twistOf);
const flipTable = makeMoveTable(2048, setFlip, flipOf);
const sliceTable = makeMoveTable(495, setSlice, sliceOf);
const cornerPermTable = makeMoveTable(40320, (c, v) => { c.cp = unrank(v, 8, 0); }, cornerPermOf);
const udEdgePermTable = makeMoveTable(40320, (c, v) => {
  const p = unrank(v, 8, 0);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
}, udEdgePermOf);
const slicePermTable = makeMoveTable(24, (c, v) => {
  const p = unrank(v, 4, 8);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i];
}, slicePermOf);

// ------------------------------------------------------------ pruning tables
// Phase 2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2.
const PHASE2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const ALL18 = Array.from({ length: 18 }, (_, i) => i);

function bfsDist(sizeA: number, sizeB: number, tableA: Int32Array, tableB: Int32Array,
  goalA: number, goalB: number, moves: number[]): Uint8Array {
  const dist = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = goalA * sizeB + goalB;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = dist[cur] + 1;
    for (const m of moves) {
      const na = tableA[m * sizeA + a], nb = tableB[m * sizeB + b];
      const idx = na * sizeB + nb;
      if (dist[idx] === 255) { dist[idx] = d; queue[tail++] = idx; }
    }
  }
  return dist;
}
const twistSliceDist = bfsDist(2187, 495, twistTable, sliceTable, 0, SLICE_HOME, ALL18);
const flipSliceDist = bfsDist(2048, 495, flipTable, sliceTable, 0, SLICE_HOME, ALL18);
const cornerSliceDist = bfsDist(40320, 24, cornerPermTable, slicePermTable, 0, 0, PHASE2);
const edgeSliceDist = bfsDist(40320, 24, udEdgePermTable, slicePermTable, 0, 0, PHASE2);

const heuristic1 = (twist: number, flip: number, slice: number): number =>
  Math.max(twistSliceDist[twist * 495 + slice], flipSliceDist[flip * 495 + slice]);
const heuristic2 = (cp: number, ep: number, sp: number): number =>
  Math.max(cornerSliceDist[cp * 24 + sp], edgeSliceDist[ep * 24 + sp]);

// ------------------------------------------------------------ search
const faceAxis = (face: number): number => face % 3;
// Never repeat a face, and never turn two faces of one axis in the wrong order.
function moveFollows(face: number, prevFace: number): boolean {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (faceAxis(face) === faceAxis(prevFace) && face < prevFace) return false;
  return true;
}

let visited = 0;
let visitBudget = 0;

// Depth-first phase-2 search with a move limit; path collects the moves.
const p2Slots: Int32Array[] = Array.from({ length: 24 }, () => new Int32Array(10 * 5));
function phase2Search(cp: number, ep: number, sp: number, hCur: number,
  depth: number, limit: number, prevFace: number, path: number[]): boolean {
  if (visited++ > visitBudget) return false;
  if (cp === 0 && ep === 0 && sp === 0) return true;
  if (depth === limit) return false;
  if (depth + hCur > limit) return false;
  const slot = p2Slots[depth];
  let n = 0;
  for (const m of PHASE2) {
    const face = (m / 3) | 0;
    if (!moveFollows(face, prevFace)) continue;
    const ncp = cornerPermTable[m * 40320 + cp];
    const nep = udEdgePermTable[m * 40320 + ep];
    const nsp = slicePermTable[m * 24 + sp];
    const h = heuristic2(ncp, nep, nsp);
    if (depth + 1 + h > limit) continue;
    // Insertion-sort candidates by heuristic so the most promising go first.
    let i = n++;
    while (i > 0 && slot[(i - 1) * 5] > h) {
      for (let k = 0; k < 5; k++) slot[i * 5 + k] = slot[(i - 1) * 5 + k];
      i--;
    }
    slot[i * 5] = h; slot[i * 5 + 1] = m;
    slot[i * 5 + 2] = ncp; slot[i * 5 + 3] = nep; slot[i * 5 + 4] = nsp;
  }
  for (let i = 0; i < n; i++) {
    const m = slot[i * 5 + 1];
    path.push(m);
    if (phase2Search(slot[i * 5 + 2], slot[i * 5 + 3], slot[i * 5 + 4],
      slot[i * 5], depth + 1, limit, (m / 3) | 0, path)) return true;
    path.pop();
    if (visited > visitBudget) return false;
  }
  return false;
}

function solvePhase2(cube: Cube, maxLimit: number): number[] | null {
  const cp = cornerPermOf(cube), ep = udEdgePermOf(cube), sp = slicePermOf(cube);
  for (let limit = heuristic2(cp, ep, sp); limit <= maxLimit; limit++) {
    const path: number[] = [];
    if (phase2Search(cp, ep, sp, heuristic2(cp, ep, sp), 0, limit, -1, path)) return path;
    if (visited > visitBudget) return null;
  }
  return null;
}

const p1Slots: Int32Array[] = Array.from({ length: 24 }, () => new Int32Array(18 * 5));
// Enumerate phase-1 prefixes of exactly `depth` moves; whenever one lands in
// the subgroup, solve phase 2 under the remaining length budget. Returns true
// when the node budget is spent (or a first solution was found, if asked).
function phase1Enumerate(
  twist: number, flip: number, slice: number, hCur: number,
  depth: number, limit: number, prevFace: number, path: number[],
  best: { moves: number[] | null; len: number },
  stopAtFirst: boolean,
  prefixCube: Cube,
): boolean {
  if (visited++ > visitBudget) return true;
  if (depth === limit) {
    if (twist === 0 && flip === 0 && slice === SLICE_HOME) {
      let c = prefixCube;
      for (const m of path) c = applyMove(c, m);
      const p2 = solvePhase2(c, best.len - 1 - depth);
      if (p2 !== null && depth + p2.length < best.len) {
        best.moves = [...path, ...p2];
        best.len = depth + p2.length;
        if (stopAtFirst) return true;
      }
    }
    return visited > visitBudget;
  }
  if (depth + hCur > limit) return false;
  const slot = p1Slots[depth];
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!moveFollows(face, prevFace)) continue;
    const nt = twistTable[m * 2187 + twist];
    const nf = flipTable[m * 2048 + flip];
    const ns = sliceTable[m * 495 + slice];
    const h = heuristic1(nt, nf, ns);
    if (depth + 1 + h > limit) continue;
    let i = n++;
    while (i > 0 && slot[(i - 1) * 5] > h) {
      for (let k = 0; k < 5; k++) slot[i * 5 + k] = slot[(i - 1) * 5 + k];
      i--;
    }
    slot[i * 5] = h; slot[i * 5 + 1] = m;
    slot[i * 5 + 2] = nt; slot[i * 5 + 3] = nf; slot[i * 5 + 4] = ns;
  }
  for (let i = 0; i < n; i++) {
    const m = slot[i * 5 + 1];
    path.push(m);
    const stop = phase1Enumerate(slot[i * 5 + 2], slot[i * 5 + 3], slot[i * 5 + 4],
      slot[i * 5], depth + 1, limit, (m / 3) | 0, path, best, stopAtFirst, prefixCube);
    path.pop();
    if (stop) return true;
  }
  return false;
}

function mergeSameFace(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0, p = (m % 3) + 1;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const prev = out.pop()!;
      const sum = (((prev % 3) + 1) + p) % 4;
      if (sum !== 0) out.push(face * 3 + sum - 1);
    } else out.push(m);
  }
  return out;
}

const NODES_PER_CUBE = 3000000;

function solveCube(cube: Cube): number[] {
  if (isSolved(cube)) return [];
  visited = 0;
  visitBudget = NODES_PER_CUBE;
  const twist = twistOf(cube), flip = flipOf(cube), slice = sliceOf(cube);
  const h0 = heuristic1(twist, flip, slice);
  const best: { moves: number[] | null; len: number } = { moves: null, len: 100 };
  // First pass: shortest phase-1 prefixes first, stop at the first solution.
  for (let d = h0; d <= 12 && best.moves === null; d++) {
    best.len = d + 19;
    phase1Enumerate(twist, flip, slice, h0, 0, d, -1, [], best, true, cube);
    if (visited > visitBudget) break;
  }
  if (best.moves === null) {
    // Budget ran out mid-pass: retry from scratch with a generous bound.
    visited = 0;
    best.len = 31;
    for (let d = h0; d <= 12 && best.moves === null; d++) {
      phase1Enumerate(twist, flip, slice, h0, 0, d, -1, [], best, true, cube);
    }
  }
  if (best.moves === null) return [];
  // Improvement pass: deeper phase-1 prefixes while they can still win.
  for (let d = h0; d <= 12; d++) {
    if (d >= best.len) break;
    if (visited > visitBudget) break;
    phase1Enumerate(twist, flip, slice, h0, 0, d, -1, [], best, false, cube);
  }
  const merged = mergeSameFace(best.moves);
  let check = cube;
  for (const m of merged) check = applyMove(check, m);
  if (isSolved(check)) return merged;
  let check2 = cube;
  for (const m of best.moves) check2 = applyMove(check2, m);
  return isSolved(check2) ? best.moves : [];
}

const FACE_LETTERS = 'URFDLB';
const moveText = (m: number): string =>
  FACE_LETTERS[(m / 3) | 0] + ((m % 3) === 1 ? '2' : (m % 3) === 2 ? "'" : '');

// ------------------------------------------------------------ entry point
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(IN_DIR).sort()) {
  let answer = '';
  try {
    const cube = parseFacelets(readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) answer = solveCube(cube).map(moveText).join(' ');
  } catch {
    answer = '';
  }
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), answer + '\n');
}
