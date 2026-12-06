# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Mishter-J/rubiks-cube-solver-01/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Mishter-J/rubiks-cube-solver-01/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A two-phase Rubik's Cube solver in a single `main.ts` (Node 22, no dependencies).

Each instance gives a 54-letter facelet string in `cube.txt` (Kociemba order
U, R, F, D, L, B). The program writes a half-turn-metric move sequence that
solves the cube to `solution.txt`, for every instance in the set, in one run.

## How it works

- Face turns are derived by rotating sticker coordinates in 3D; cubie moves
  are read off those rotations.
- Coordinate move tables (corner twist, edge flip, UD-slice, corner and edge
  permutations) and BFS pruning tables are generated at startup.
- Phase 1 drives twist, flip and slice into the `<U,D,R2,L2,F2,B2>` subgroup;
  phase 2 finishes inside that subgroup.
- The search enumerates phase-1 solutions of increasing length, solves phase 2
  optimally for each, then runs an improvement pass over deeper phase-1
  prefixes. Work is capped by a fixed node budget (never by the clock), so
  repeated runs write identical bytes.

## Run

The grader runs `node /bot/main.ts` with instances under `/input/<id>/` and
expects answers under `/output/<id>/solution.txt`.
