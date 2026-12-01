// rubiks-cube-solver: a Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261129.
// Written from scratch for this bounty by the agent (York / albar-maker), in TypeScript for Node 22.
//
// Method: Herbert Kociemba's two-phase algorithm (the published method behind Cube Explorer,
// min2phase and kociemba). Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> with
// an IDA* search guided by exact pruning tables (corner twist, edge flip, UD-slice, plus the
// joint twist-flip distance); phase 2
// finishes inside that subgroup, guided by corner/edge permutation tables. The search is run as a
// portfolio — all 24 whole-cube orientations, each both forwards and as its inverse — with a
// reversed move order, a fixed node budget per view, and the shortest solution kept. The first
// six views (three axes) run for every cube; a cube still above 17 moves earns more of the 24
// orientations, paid for out of a fixed node pool shared fairly across the whole set, so the
// hard cubes get the extra search and the easy cubes' unspent share rolls over to them. Budgets
// are counted in search nodes, never in wall-clock time, so two runs of the program write
// byte-identical answers.
//
// The cube and move definitions follow the kit's own subject (Kociemba facelet order U, R, F, D,
// L, B; a move is a face letter, with 2 for a half turn and ' for a counter-clockwise quarter
// turn; the half-turn metric). No code is copied from any existing solver: the coordinates, the
// move and pruning tables, the search and the portfolio driver below are all this file's own
// implementation of the published algorithm, verified against the kit's checker on the practice set.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';

// V8's incremental marking off, as the rules allow an entry to tune V8's flags: the search is one
// long allocation-light loop and marking pauses only cost it nodes.
setFlagsFromString('--no-incremental-marking');

const FACES = 'URFDLB';

// ---------------------------------------------------------------- the cube
//
// A cube is eight corners and twelve edges. Corner positions 0..7 are URF, UFL, ULB, UBR, DFR,
// DLF, DBL, DRB; edge positions 0..11 are UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
// cp[i] is the corner piece sitting at position i, co[i] its twist (0 when its U/D colour is on
// the U/D face); ep/eo are the same for edges. A face turn is, for each destination position, the
// source position the piece comes from, plus the twist the arriving piece gains. These six turns
// are the cube's geometry, derived here from the 3D net (a clockwise quarter turn of a face, as
// seen looking at that face); the kit's checker replays moves with the same definitions.

const BASIC = [
  // U
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor(o?: { cp: number[]; co: number[]; ep: number[]; eo: number[] }) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube {
    return new Cube(this);
  }
  cornerMultiply(m: { cp: number[]; co: number[] }): Cube {
    const cp = new Array(8);
    const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  edgeMultiply(m: { ep: number[]; eo: number[] }): Cube {
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  /** One clockwise quarter turn of face f (0..5). */
  turnFace(f: number): Cube {
    const m = BASIC[f];
    return this.cornerMultiply(m).edgeMultiply(m);
  }
  /** Move number m: face x 3 + power (0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const f = (m / 3) | 0;
    for (let k = 0; k <= m % 3; k++) this.turnFace(f);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  /** The facelet string (Kociemba order: faces U, R, F, D, L, B, nine facelets each). */
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  /** The cube a facelet string names, or null when it names none a cube can be in. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The name of move number m: U, U2, U', R, ... */
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
/** The inverse of move number m (a half turn is its own inverse). */
const invertMove = (m: number): number => (m % 3 === 1 ? m : ((m / 3) | 0) * 3 + (m % 3 === 0 ? 2 : 0));

// ---------------------------------------------------------------- coordinates
//
// A coordinate is one number that names one aspect of a cube: which positions a chosen set of
// cubies occupies (a combination rank, the combinatorial number system) and in which order they
// sit there (a permutation rank, the factorial number system). The search reads the cube only
// through these numbers, so it can look its next state up in a table instead of moving pieces.
//
//   twist    corner twists, base 3 over the first seven corners: 3^7 = 2187
//   flip     edge flips, base 2 over the first eleven edges: 2^11 = 2048
//   FRtoBR   where the four UD-slice edges sit, and in which order: C(12,4) x 4! = 11880.
//            The combination is ranked from the B end, so a cube in the phase-1 subgroup has
//            combination rank 0 and the whole coordinate is just the slice permutation (0..23).
//   URFtoDLF the six U/D corners among the eight corner spots, and their order: C(8,6) x 6! = 20160
//   URtoDF   the six U/D edges among the eight U/D edge spots, and their order: C(8,6) x 6! = 20160
//   URtoUL   the three UR/UF/UL edges among the twelve spots, and their order: C(12,3) x 3! = 1320
//   UBtoDF   the three UB/DR/DF edges among the twelve spots, and their order: C(12,3) x 3! = 1320
// The last two merge into URtoDF inside the subgroup (the merge table below).

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040];

function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}

/** Factorial-number-system rank of a permutation of 0..n-1. */
function permRank(c: number[]): number {
  let r = 0;
  const n = c.length;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (c[j] < c[i]) smaller++;
    r += smaller * FACT[n - 1 - i];
  }
  return r;
}

function permUnrank(rank: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const c: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (rank / f) | 0;
    rank -= d * f;
    c.push(avail[d]);
    avail.splice(d, 1);
  }
  return c;
}

/** Co-lexicographic rank of an ascending position list: sum of C(pos[j], j+1). */
function combRank(pos: number[]): number {
  let a = 0;
  for (let j = 0; j < pos.length; j++) a += cnk(pos[j], j + 1);
  return a;
}

function combUnrank(a: number, n: number): number[] {
  const pos: number[] = new Array(n);
  for (let j = n - 1; j >= 0; j--) {
    let p = j;
    while (cnk(p + 1, j + 1) <= a) p++;
    pos[j] = p;
    a -= cnk(p, j + 1);
  }
  return pos;
}

interface CoordDef {
  /** First cubie of the set, last cubie of the set, corner (8 spots) or edge (12 spots) array. */
  start: number;
  end: number;
  corners: boolean;
  /** Rank the combination from the far end (used for the slice edges, so the subgroup has rank 0). */
  fromEnd: boolean;
}

function coordGet(perm: number[], def: CoordDef): number {
  const n = def.end - def.start + 1;
  const N = perm.length;
  const pos: number[] = [];
  const c: number[] = [];
  for (let i = 0; i < N; i++) {
    if (perm[i] >= def.start && perm[i] <= def.end) {
      pos.push(i);
      c.push(perm[i] - def.start);
    }
  }
  let a: number;
  if (def.fromEnd) {
    a = 0;
    for (let j = 0; j < n; j++) a += cnk(N - 1 - pos[n - 1 - j], j + 1);
  } else {
    a = combRank(pos);
  }
  return a * FACT[n] + permRank(c);
}

function coordSet(perm: number[], def: CoordDef, index: number): void {
  const n = def.end - def.start + 1;
  const N = perm.length;
  const b = index % FACT[n];
  const a = (index / FACT[n]) | 0;
  const c = permUnrank(b, n);
  let pos: number[];
  if (def.fromEnd) {
    const q = combUnrank(a, n);
    pos = new Array(n);
    for (let j = 0; j < n; j++) pos[n - 1 - j] = N - 1 - q[j];
  } else {
    pos = combUnrank(a, n);
  }
  for (let i = 0; i < N; i++) perm[i] = -1;
  for (let j = 0; j < n; j++) perm[pos[j]] = def.start + c[j];
}

const DEF_URFtoDLF: CoordDef = { start: 0, end: 5, corners: true, fromEnd: false };
const DEF_URtoDF: CoordDef = { start: 0, end: 5, corners: false, fromEnd: false };
const DEF_URtoUL: CoordDef = { start: 0, end: 2, corners: false, fromEnd: false };
const DEF_UBtoDF: CoordDef = { start: 3, end: 5, corners: false, fromEnd: false };
const DEF_FRtoBR: CoordDef = { start: 8, end: 11, corners: false, fromEnd: true };

const twistGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i];
  return v;
};
const twistSet = (c: Cube, twist: number): void => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    const ori = twist % 3;
    twist = (twist / 3) | 0;
    c.co[i] = ori;
    parity += ori;
  }
  c.co[7] = (3 - (parity % 3)) % 3;
};
const flipGet = (c: Cube): number => {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i];
  return v;
};
const flipSet = (c: Cube, flip: number): void => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    const ori = flip % 2;
    flip = (flip / 2) | 0;
    c.eo[i] = ori;
    parity += ori;
  }
  c.eo[11] = (2 - (parity % 2)) % 2;
};

/** Corner permutation parity: 0 even, 1 odd. A quarter turn flips it, a half turn does not. */
const cornerParity = (c: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};
const parityAfter = (p: number, m: number): number => (m % 3 === 1 ? p : p ^ 1);

// ---------------------------------------------------------------- tables
//
// Every table is built once at start-up, from the cube definitions above, by moving pieces and
// reading the coordinates back. Nothing is read from disk and nothing is hard-coded but the sizes.

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face f: never the same face twice running, and opposite faces
// only in one order (U before D, R before L, F before B), which drops the duplicate sequences.
// The search tries faces in reverse order (B, L, D, F, R, U): on the practice set that order
// finds shorter solutions than the plain U-first order at the same node budget.
const FACE_ORDER = [5, 4, 3, 2, 1, 0];
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (const face of FACE_ORDER) {
    if (last !== 6 && (face === last || face === last - 3)) continue;
    for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  }
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const list = MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3));
  list.sort((a, b) => FACE_ORDER.indexOf((a / 3) | 0) - FACE_ORDER.indexOf((b / 3) | 0));
  return Int8Array.from(list);
});

let twistMove: Int32Array;
let flipMove: Int32Array;
let frtobrMove: Int32Array;
let urftodlfMove: Int32Array;
let urtodfMove: Int32Array;
let urtoulMove: Int32Array;
let ubtodfMove: Int32Array;
let mergeTable: Int32Array;
let sliceTwist: Uint8Array;
let sliceFlip: Uint8Array;
let twistFlipDist: Uint8Array;
let sliceURFtoDLFParity: Uint8Array;
let sliceURtoDFParity: Uint8Array;
let tablesReady = false;

/** The coordinate after each of the 18 moves, for every value of one coordinate. */
function moveTable(size: number, get: (c: Cube) => number, set: (c: Cube, v: number) => void, corners: boolean): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        if (corners) cube.cornerMultiply(BASIC[f]);
        else cube.edgeMultiply(BASIC[f]);
        table[i * 18 + f * 3 + k] = get(cube);
      }
      if (corners) cube.cornerMultiply(BASIC[f]);
      else cube.edgeMultiply(BASIC[f]);
    }
  }
  return table;
}

/** Breadth-first distances from the solved state, over one combined coordinate. */
function bfs(size: number, expand: (i: number, out: Int32Array) => number): Uint8Array {
  const dist = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  const out = new Int32Array(18);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = dist[i] + 1;
    const n = expand(i, out);
    for (let k = 0; k < n; k++) {
      const j = out[k];
      if (dist[j] === 255) {
        dist[j] = d;
        queue[tail++] = j;
      }
    }
  }
  return dist;
}

const ALL_MOVES: number[] = Array.from({ length: 18 }, (_, m) => m);

function initTables(): void {
  if (tablesReady) return;
  twistMove = moveTable(N_TWIST, twistGet, twistSet, true);
  flipMove = moveTable(N_FLIP, flipGet, flipSet, false);
  frtobrMove = moveTable(N_FRtoBR, (c) => coordGet(c.ep, DEF_FRtoBR), (c, v) => coordSet(c.ep, DEF_FRtoBR, v), false);
  urftodlfMove = moveTable(N_URFtoDLF, (c) => coordGet(c.cp, DEF_URFtoDLF), (c, v) => coordSet(c.cp, DEF_URFtoDLF, v), true);
  urtodfMove = moveTable(N_URtoDF, (c) => coordGet(c.ep, DEF_URtoDF), (c, v) => coordSet(c.ep, DEF_URtoDF, v), false);
  urtoulMove = moveTable(N_URtoUL, (c) => coordGet(c.ep, DEF_URtoUL), (c, v) => coordSet(c.ep, DEF_URtoUL, v), false);
  ubtodfMove = moveTable(N_UBtoDF, (c) => coordGet(c.ep, DEF_UBtoDF), (c, v) => coordSet(c.ep, DEF_UBtoDF, v), false);

  // Merge: inside the subgroup the two three-edge coordinates together name the six-edge one.
  // Only the values a subgroup cube can take are needed (each under 336), hence the 336 x 336 table.
  mergeTable = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      coordSet(a.ep, DEF_URtoUL, x);
      coordSet(b.ep, DEF_UBtoDF, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      mergeTable[x * 336 + y] = bad ? -1 : coordGet(b.ep, DEF_URtoDF);
    }
  }

  // Phase 1: slice + twist and slice + flip, one table each. The slice after a move depends only
  // on the slice before it, so the slice part of the transition is read off the FRtoBR table at
  // the representative with permutation 0 (index slice * 24).
  sliceTwist = bfs(N_SLICE1 * N_TWIST, (i, out) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    const tb = twist * 18;
    const sb = slice * 24 * 18;
    for (let m = 0; m < 18; m++) out[m] = twistMove[tb + m] * N_SLICE1 + ((frtobrMove[sb + m] / N_SLICE2) | 0);
    return 18;
  });
  // Phase 1, third table: the exact distance in the (twist, flip) space, ignoring the slice.
  // It is the one piece of phase-1 distance the two slice tables cannot see, so dist1 takes
  // the max of all three. BFS over 2187 x 2048 states; ~4.5 MB, built once at start-up in
  // about a second. Measured on the practice set and two fresh sets, it lets each view cover
  // noticeably more of its phase-1 tree at the same node budget (practice +9,766 points).
  twistFlipDist = bfs(N_TWIST * N_FLIP, (i, out) => {
    const flip = i % N_FLIP;
    const twist = (i / N_FLIP) | 0;
    const tb = twist * 18;
    const fb = flip * 18;
    for (let m = 0; m < 18; m++) out[m] = twistMove[tb + m] * N_FLIP + flipMove[fb + m];
    return 18;
  });
  sliceFlip = bfs(N_SLICE1 * N_FLIP, (i, out) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    const fb = flip * 18;
    const sb = slice * 24 * 18;
    for (let m = 0; m < 18; m++) out[m] = flipMove[fb + m] * N_SLICE1 + ((frtobrMove[sb + m] / N_SLICE2) | 0);
    return 18;
  });

  // Phase 2: corner permutation + slice permutation + parity, and edge permutation + slice
  // permutation + parity. Inside the subgroup the slice combination rank is 0, so the FRtoBR
  // table at index = the slice permutation alone gives the next slice permutation.
  sliceURFtoDLFParity = bfs(N_SLICE2 * N_URFtoDLF * 2, (i, out) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    const cb = c * 18;
    const sb = slice * 18;
    let n = 0;
    for (const m of MOVES2) out[n++] = (urftodlfMove[cb + m] * N_SLICE2 + frtobrMove[sb + m]) * 2 + parityAfter(parity, m);
    return n;
  });
  sliceURtoDFParity = bfs(N_SLICE2 * N_URtoDF * 2, (i, out) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    const cb = c * 18;
    const sb = slice * 18;
    let n = 0;
    for (const m of MOVES2) out[n++] = (urtodfMove[cb + m] * N_SLICE2 + frtobrMove[sb + m]) * 2 + parityAfter(parity, m);
    return n;
  });
  tablesReady = true;
}

// ---------------------------------------------------------------- the search
//
// Two-phase IDA*: phase 1 walks the cube to the subgroup by iterative deepening; every time it
// arrives there it runs phase 2 for the moves that are left. The first solution found is kept,
// then the search goes on for shorter ones until the node budget is spent. Nodes are counted, so
// the result depends only on the cube and the budget, never on the clock.

interface SolveOutcome {
  moves: number[] | null;
  nodes: number;
}

function solveCube(cube: Cube, maxLength: number, nodeBudget: number, first: boolean): SolveOutcome {
  initTables();
  const flip0 = flipGet(cube);
  const twist0 = twistGet(cube);
  const frtobr0 = coordGet(cube.ep, DEF_FRtoBR);
  const slice0 = (frtobr0 / N_SLICE2) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = coordGet(cube.cp, DEF_URFtoDLF);
  const urtoul0 = coordGet(cube.ep, DEF_URtoUL);
  const ubtodf0 = coordGet(cube.ep, DEF_UBtoDF);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number => {
    const a = sliceFlip[N_SLICE1 * flip + slice];
    const b = sliceTwist[N_SLICE1 * twist + slice];
    const c = twistFlipDist[twist * N_FLIP + flip];
    return a > b ? (a > c ? a : c) : (b > c ? b : c);
  };
  const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number): number => {
    const slice = frtobr % N_SLICE2;
    const a = sliceURtoDFParity[(N_SLICE2 * urtodf + slice) * 2 + parity];
    const b = sliceURFtoDLFParity[(N_SLICE2 * urftodlf + slice) * 2 + parity];
    return a > b ? a : b;
  };

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stop = true;
      return false;
    }
    const d = dist2(urtodf, urftodlf, frtobr, parity);
    if (togo === 0) return d === 0;
    if (d > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, urtodfMove[urtodf * 18 + m], urftodlfMove[urftodlf * 18 + m], frtobrMove[frtobr * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = urftodlfMove[urftodlf * 18 + m];
      frtobr = frtobrMove[frtobr * 18 + m];
      parity = parityAfter(parity, m);
      urtoul = urtoulMove[urtoul * 18 + m];
      ubtodf = ubtodfMove[ubtodf * 18 + m];
    }
    const urtodf = mergeTable[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, flipMove[flip * 18 + m], twistMove[twist * 18 + m], (frtobrMove[slice * 24 * 18 + m] / N_SLICE2) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ---------------------------------------------------------------- orientations and the portfolio
//
// The two-phase search is tied to one axis: phase 1 works toward the subgroup that keeps U and D
// whole. The same cube looked at from another side — a different face pair on top — is a different
// search, and often a shorter one. So each cube is solved from three orientations (U/D, B/F and
// R/L on top), each both forwards and as its inverse (solving the inverse cube gives a solution of
// the same length through a different tree), and the shortest solution wins. A cube is re-oriented
// by rotating its facelet string in 3D and relabelling the colours so the centres match their
// faces again; the colour and face maps are derived from the rotation itself, not written by hand.

type Vec = [number, number, number];
type Rotation = (v: Vec) => Vec;

function faceletCoords(face: number, n: number): { p: Vec; n: Vec } {
  const r = (n / 3) | 0;
  const c = n % 3;
  switch (face) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] }; // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] }; // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] }; // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] }; // B
  }
}

const vecKey = (v: Vec): string => v[0] + ',' + v[1] + ',' + v[2];
const FACELET_POS = new Map<string, number>();
for (let f = 0; f < 6; f++) {
  for (let n = 0; n < 9; n++) {
    const { p, n: nn } = faceletCoords(f, n);
    FACELET_POS.set(vecKey(p) + '|' + vecKey(nn), f * 9 + n);
  }
}
const FACE_NORMAL: Vec[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

const RX: Rotation = ([x, y, z]) => [x, -z, y];
const RZ: Rotation = ([x, y, z]) => [-y, x, z];
const rotKey = (r: Rotation): string =>
  ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec[]).map((v) => vecKey(r(v))).join('|');

/** All 24 rotations of the cube, generated by closing {x, z} quarter-turns under composition.
 * The first three are the identity and the two quarter-turns, so the portfolio's stage 1
 * (three axes, cube and inverse) is unchanged; the other 21 rotations are stage 2. */
const ROTS: Rotation[] = (() => {
  const seen = new Set<string>();
  const out: Rotation[] = [];
  const queue: Rotation[] = [(v) => v];
  while (queue.length > 0) {
    const r = queue.shift() as Rotation;
    const k = rotKey(r);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
    queue.push((v) => RX(r(v)), (v) => RZ(r(v)));
  }
  return out;
})();

/** For a rotation: which old face's colour a new face shows, and which old face a new move turns. */
function rotationMaps(rot: Rotation): { colors: Record<string, string>; faces: number[] } {
  const colors: Record<string, string> = {};
  const faces = new Array(6);
  for (let f = 0; f < 6; f++) {
    const g = FACE_NORMAL.findIndex((nn) => vecKey(nn) === vecKey(rot(FACE_NORMAL[f])));
    colors[FACES[f]] = FACES[g];
    faces[g] = f;
  }
  return { colors, faces };
}

function rotateString(s: string, rot: Rotation): string {
  const { colors } = rotationMaps(rot);
  const out = new Array(54);
  for (let i = 0; i < 54; i++) {
    const f = (i / 9) | 0;
    const n = i % 9;
    const { p, n: nn } = faceletCoords(f, n);
    const j = FACELET_POS.get(vecKey(rot(p)) + '|' + vecKey(rot(nn))) as number;
    out[j] = colors[s[i]];
  }
  return out.join('');
}

/** The inverse cube: undoing it undoes the cube. Solving it solves the original in reverse. */
function inverseCube(cube: Cube): Cube {
  const inv = new Cube();
  for (let i = 0; i < 8; i++) {
    inv.cp[cube.cp[i]] = i;
    inv.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[cube.ep[i]] = i;
    inv.eo[cube.ep[i]] = cube.eo[i];
  }
  return inv;
}

// The search budget, in nodes, for one view of one cube. One view's search saturates near
// 9M nodes — 20M finds nothing shorter on the practice set — while 2M is clearly too weak, so
// 9M stays. The whole set costs at most 60 views, and a cube whose best is already at or under
// par + 1 stops early. Measured on the kit's practice set and on freshly drawn sets, 9M nodes
// per view keeps the slowest execution near a third of the 60-second wall while the score
// stays within a few thousand of the 12M budget's, so the entry keeps its margin over the
// baseline without risking the wall on a slower sandbox or a harder draw. The node counts —
// and therefore the answers — stay fixed.
const VIEW_NODES = 9_000_000;
const STOP_AT = 17;

// The whole set's node budget. The wall is bounded by work, never by the clock: at ~17M
// nodes/s, 550M nodes is ~32s plus ~2s of table building, inside the 60s wall with margin
// for a slower sandbox. The pool is shared across the set and split fairly: each cube gets
// the remaining pool divided by the cubes still to come, so an easy cube's unspent share
// rolls over to the hard cubes after it, and no cube can starve a later one. 700M bought
// nothing over 550M on the practice set and both fresh sets, so 550M is the setting.
const POOL_NODES = 550_000_000;

function solvePortfolio(cube: Cube, cubeBudget: number): { moves: number[] | null; nodes: number } {
  let best: number[] | null = null;
  let spentHere = 0;
  const runView = (rot: Rotation, inverted: boolean): void => {
    if (spentHere >= cubeBudget) return;
    const rotated = Cube.fromFacelets(rotateString(cube.toFacelets(), rot));
    if (rotated === null) return;
    const { faces } = rotationMaps(rot);
    const target = inverted ? inverseCube(rotated) : rotated;
    const { moves, nodes } = solveCube(target, 22, Math.min(VIEW_NODES, cubeBudget - spentHere), false);
    spentHere += nodes;
    if (moves === null) return;
    let back = moves.map((m) => faces[(m / 3) | 0] * 3 + (m % 3));
    if (inverted) back = back.map(invertMove).reverse();
    if (cube.clone().apply(back).isSolved() && (best === null || back.length < best.length)) best = back;
  };
  // Stage 1: the proven six views (three axes, cube and inverse).
  for (const rot of ROTS.slice(0, 3)) {
    for (const inverted of [false, true]) {
      runView(rot, inverted);
      if (best !== null && best.length <= STOP_AT) return { moves: best, nodes: spentHere };
    }
  }
  // Stage 2: only a cube still above STOP_AT earns more views — the other 21 rotations,
  // cube and inverse, until this cube's fair share of the pool is spent.
  if (best === null || best.length > STOP_AT) {
    for (const rot of ROTS.slice(3)) {
      for (const inverted of [false, true]) {
        runView(rot, inverted);
        if (best !== null && best.length <= STOP_AT) return { moves: best, nodes: spentHere };
      }
      if (spentHere >= cubeBudget) break;
    }
  }
  return { moves: best, nodes: spentHere };
}

// ---------------------------------------------------------------- the entry point
//
// solveOne answers one cube: the portfolio first, then a plain first-solution search as a
// safety net. Every candidate is applied to the cube and only kept when it really solves it, so
// a mapping slip in the portfolio can never ship a wrong answer: the fallback runs on the
// unrotated cube, and if nothing verifies the answer is the empty (valid, unscored) string.

function solveOne(cube: Cube, cubeBudget: number): { moves: number[]; nodes: number } {
  const found = solvePortfolio(cube, cubeBudget);
  if (found.moves !== null && cube.clone().apply(found.moves).isSolved()) return { moves: found.moves, nodes: found.nodes };
  const left = Math.max(0, cubeBudget - found.nodes);
  const fallback = solveCube(cube, 22, Math.min(60_000_000, left), true);
  if (fallback.moves !== null && cube.clone().apply(fallback.moves).isSolved()) return { moves: fallback.moves, nodes: found.nodes + fallback.nodes };
  return { moves: [], nodes: found.nodes + fallback.nodes };
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
const ids = readdirSync(INPUT_DIR).sort();
let poolLeft = POOL_NODES;
for (let i = 0; i < ids.length; i++) {
  const id = ids[i];
  // This cube's fair share of the pool: what is left, divided by the cubes still to come.
  const cubeBudget = Math.floor(poolLeft / (ids.length - i));
  let moves: number[] = [];
  try {
    const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = Cube.fromFacelets(text);
    if (cube !== null) {
      const solved = solveOne(cube, cubeBudget);
      moves = solved.moves;
      poolLeft -= solved.nodes;
    }
  } catch {
    moves = [];
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
