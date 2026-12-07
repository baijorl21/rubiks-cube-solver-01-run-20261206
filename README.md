# Rubik's Cube Solver

[![Bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/baijorl21/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![Reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/baijorl21/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Kociemba two-phase Rubik's Cube solver written in TypeScript for make.fun's
"Build the best Rubik's Cube solver, 6 December 2026" bounty ($150 in USDC).
One program answers all 10 scrambled cubes of a set, as short as it can in
the half-turn metric, deterministically: work is budgeted by a fixed node
count per cube, never by the clock, so two runs write identical bytes.

## Run

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

`main.ts` reads `cube.txt` (54-letter facelet string) from each
`$MAKEFUN_INPUT_DIR/<id>/` and writes the move string to
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt`.
