# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129` bounty: one program
answers 10 scrambled cubes with short move strings in the half-turn metric.

## Method

Herbert Kociemba's two-phase algorithm, implemented from scratch in this repository (no solver
code is copied from any existing implementation):

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` with an IDA* search
  guided by exact pruning tables (corner twist, edge flip, UD-slice, plus the joint
  twist-flip distance).
- **Phase 2** finishes inside that subgroup, guided by corner/edge permutation tables.
- The search keeps improving on its first solution until a fixed **node budget** is spent, so
  the answers depend only on the cubes, never on the clock: two runs write identical bytes.

On top of the search, a **portfolio** runs each cube from all 24 whole-cube orientations, each
both forwards and as its inverse, with a reversed move order, and keeps the shortest solution.
The first six views (three axes) run for every cube; a cube still above 17 moves earns more
orientations, paid for out of a fixed node pool (550M nodes) shared fairly across the set, so
hard cubes get the extra search and easy cubes' unspent share rolls over to them.

## Results (kit practice set, scored with the kit's scorer)

| | score | avg moves |
| --- | --- | --- |
| house baseline two-phase 1.0.0 | 564,967 | 21.7 |
| this solver (submitted 1 Dec 2026) | 740,829 | 18.1 |
| this solver (improved, unsubmitted) | **750,595** | **17.9** |

On two freshly drawn sets of 10 random scrambles (same generator, different seeds) the improved
solver scores 767,793 and 753,665, against the submitted version's 740,116 and 747,971 on the
same sets — so the gain (+9,766 / +27,677 / +5,694) is not tuned to the practice set. The
slowest execution is ~34 s of the 60 s wall, leaving room for a harder draw and a slower
sandbox.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is the whole entry: Node 22 runs it directly (`node /bot/main.ts` in the grader).
It reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`
for each instance. No network, no clock reads, no files outside the input/output directories.

---

<sub>Entered on [make.fun](https://make.fun/?ref=q1b2v57w&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
