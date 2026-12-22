# Measurements

Date: 2026-12-22. The runs used a **release** build of fallow-rs/fallow#7200 at commit `bbbf35bd6`, on a machine with 32
cores that other work kept busy (load average 270 to 900). Thus the times are higher than on a quiet machine.

| Target of phase 1 | Result | Status |
| --- | --- | --- |
| Replay set, 3 public monorepos: at least 27 of 30 crossings, at most 3 of 30 false alarms | 30 of 30, and 0 of 30 | Met, see below |
| Change to board, 5,000 files: p50 5 s, p95 10 s | Run 1: p50 3.6 s, longest of 8: 4.9 s. Run 2: p50 3.3 s, longest of 8: 3.9 s | Met on the generated repository. **Probably not met** on TanStack/query, see below |
| The gate adds at most 150 ms (p95) to an edit | Run 1: p95 224 ms with the gate, 174 ms without. Run 2: 171 ms with the gate, 221 ms without | Met. The difference is +50 ms in run 1 and -50 ms in run 2, so it is noise |
| The worker grows by at most 2 MiB (USS) | Run 1: 2.3 MiB (46.5 and 44.2 MiB). Run 2: 0.7 MiB (47.3 and 46.6 MiB) | Met in run 2 only. In run 1 the load average was above 700, and some workers had not started fully when they were measured |
| No writes to the repository except `.fallow` | An end-to-end test compares the changed files | Met |
| Demo: aligned in less than 60 s | 4 runs with this Fallow: 2.7 s to 7.6 s from the held edit to aligned, with scripted answers | Met by the script. Not measured with two people and a real phone |

## Replay set

`bench/replay.ts` takes 20 exported functions in each clone, by a fixed random order. In 10 it adds a required parameter
(a crossing). In 10 it changes the body only (a clean pair). It finds the importing file itself, without Fallow. It
tests Fallow and the adapter of the plugin, not a full session.

| Repository | Commit | Crossings held | False alarms | Clean pairs with "Fallow cannot tell" |
| --- | --- | --- | --- | --- |
| TanStack/query | `40991b1` | 10 of 10 | 0 of 10 | 4 |
| vitejs/vite | `9bf54fb` | 10 of 10 | 0 of 10 | 0 |
| trpc/trpc | `cc24408` | 10 of 10 | 0 of 10 | 9 |

- **The set was corrected after a first run.** In that run, 5 crossings were not held. In 4 of them, all in one
  repository, a file was in a folder with the name `build`. Fallow leaves `build`, `dist` and `coverage` out by default,
  so a crossing there is not found. The fifth changed the implementation of an overloaded function, which is not its
  contract. The set now has neither.
- "Fallow cannot tell" comes from an inferred return type. It never holds an edit, so it is not a false alarm.
- The set has relative imports of named functions only. It has no types, classes, constants or package imports.

## Change to board

The time starts when the write ends. The repository has 5,000 generated files, each with one small function.

| | Run 1 | Run 2 |
| --- | --- | --- |
| No other session changed a file (n 8) | p50 3.6 s, 3.4 s to 4.9 s | p50 3.3 s, 3.1 s to 3.9 s |
| The other session edited the consumer before (n 8) | p50 3.4 s, 3.1 s to 5.4 s | p50 3.3 s, 3.1 s to 3.5 s |
| The brief alone, as a command (n 8) | p50 1.5 s, 1.4 s to 1.8 s | p50 1.5 s, 1.3 s to 1.9 s |
| One write with the gate on (n 117) | p50 49 ms, p95 224 ms | p50 44 ms, p95 171 ms |
| One write with the gate off (n 117) | p50 51 ms, p95 174 ms | p50 46 ms, p95 221 ms |

**What limits the time:** 1.5 s is the quiet time that the plugin waits for more edits. About 1.5 s is the brief. The
rest, about 0.4 s, is two small commands of Fallow and the way to the board.

An earlier version took p50 9.0 s when the other session edited the consumer before. It ran two briefs, with a debug
build of Fallow. Now `consumers_in_diff` gives these consumers, so one brief is sufficient.

**Real repositories can be slower.** The brief alone, 5 runs in each repository, one after the other:

| Repository | TypeScript and JavaScript files | The brief alone |
| --- | --- | --- |
| trpc/trpc | 1,343 | 1.6 s to 2.1 s |
| vitejs/vite | 1,759 | 1.7 s to 2.8 s |
| TanStack/query | 2,562 | 4.1 s to 5.5 s |

With the 1.5 s of quiet time, a change in TanStack/query needs about 7 s to the board. This is a calculation, not a
measurement. The time of the brief is work for Fallow, not for the plugin.

## Run them again

```sh
node bench/replay.ts <clone> [<clone> ...]     # with FALLOW_BIN. It edits files in the clones and restores them.
node --import @earendil-works/pi-roam/v1/testing/register bench/latency.ts    # with FALLOW_BIN
node --import @earendil-works/pi-roam/v1/testing/register bench/memory.ts     # Linux only
```
