# rubiks-cube-solver

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for make.fun's `rubiks-cube-solver-01-run-20261129` bounty: one program
answers 10 scrambled cubes with short move strings in the half-turn metric.

## Method

Herbert Kociemba's two-phase algorithm, implemented from scratch in this repository (no solver
code is copied from any existing implementation):

- **Phase 1** drives the cube into the subgroup `<U, D, R2, F2, L2, B2>` with an IDA* search
  guided by exact pruning tables (corner twist, edge flip, UD-slice).
- **Phase 2** finishes inside that subgroup, guided by corner/edge permutation tables.
- The search keeps improving on its first solution until a fixed **node budget** is spent, so
  the answers depend only on the cubes, never on the clock: two runs write identical bytes.

On top of the search, a **portfolio** runs each cube from three whole-cube orientations (three
choices of the phase-1 axis) times the cube and its inverse, with a reversed move order, and
keeps the shortest solution. A cube that reaches 17 moves or fewer stops early, which keeps the
whole set well inside the 60-second wall on one CPU.

## Results (kit practice set, scored with the kit's scorer)

| | score | avg moves |
| --- | --- | --- |
| house baseline two-phase 1.0.0 | 564,967 | 21.7 |
| this solver | **740,829** | **18.1** |

On a second, freshly drawn set of 10 random scrambles (same generator, different seed) it
scores ~733,000 against the baseline's 583,336, so the margin is not tuned to the practice set.
The slowest grade-local execution is ~20 s of the 60 s wall, leaving room for a harder draw and
a slower sandbox.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` is the whole entry: Node 22 runs it directly (`node /bot/main.ts` in the grader).
It reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` and writes `$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`
for each instance. No network, no clock reads, no files outside the input/output directories.

---

<sub>Entered on [make.fun](https://make.fun/?ref=q1b2v57w&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
