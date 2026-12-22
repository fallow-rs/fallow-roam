# Measurements

Date: 2026-12-22. All runs used a **debug** build of fallow-rs/fallow#7200 at commit `7a9fa7e6e`, on a machine with 32
cores that other work kept busy (load average 300 to 580). Thus the times are not the times of a released Fallow on a
quiet machine. Measure them again there before you use them.

| Target of phase 1 | Result | Status |
| --- | --- | --- |
| Replay set, 3 public monorepos: at least 27 of 30 crossings, at most 3 of 30 false alarms | 30 of 30, and 0 of 30 | Met, see below |
| Change to board, 5,000 files: p50 5 s, p95 10 s | One brief: p50 5.6 s, longest of 8: 11.9 s. Two briefs: p50 9.0 s, longest of 8: 18.0 s | **Not met** in these conditions |
| The gate adds at most 150 ms (p95) to an edit | Run 1: p95 90 ms with the gate, 124 ms without. Run 2: 481 ms with the gate, 253 ms without | **Not decided**: the noise is larger than the target |
| The worker grows by at most 2 MiB (USS) | Median 48.0 MiB with a Commons, 47.2 MiB without the plugin: 0.8 MiB | Met, but the noise is large |
| No writes to the repository except `.fallow` | An end-to-end test compares the changed files | Met |
| Demo: aligned in less than 60 s | 7.0 s from the held edit to aligned, with scripted answers | Met by the script. Not measured with two people and a real phone |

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

The time starts when the write ends. It has the 1.5 s of quiet time, then the runs of Fallow. One brief on this
repository took 2.5 s to 5.3 s in the shell on the same machine, so the CLI takes most of the time.

- **One brief**: no other session changed a file. From then on the gate holds an edit of a consumer.
- **Two briefs**: the other session edited the consumer before. Fallow leaves a consumer that is in the diff out of its
  list, so the plugin runs one more brief for the changed file.

## Run them again

```sh
node bench/replay.ts <clone> [<clone> ...]     # with FALLOW_BIN. It edits files in the clones and restores them.
node --import @earendil-works/pi-roam/v1/testing/register bench/latency.ts    # with FALLOW_BIN
node --import @earendil-works/pi-roam/v1/testing/register bench/memory.ts     # Linux only
```
