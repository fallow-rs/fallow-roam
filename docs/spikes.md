# Spikes

Status: done, 2026-12-22. This record gives the questions, the method and the results. The spike code is in
`spikes/gate-probe/`. It is not part of the plugin.

## Setup

- `@earendil-works/pi-roam` 1.11.0 from npm, Node 26.15.1.
- Roam's real test server (`testServer` from `/v1/testing`): the real server in the test process, real session
  workers, the coding tools, the subagents plugin, and the test model provider (`TEST_MODEL_PROVIDER`). The test model
  replies from a script, so no model cost.
- A probe plugin, `fallow.probe`. It has one configuration kind. The agents hold its thing, so the part of the kind
  installs a `beforeTool` hook. For each `edit` and `write` call the hook records the tool name, the path, the session,
  the conversation, the parent call and the location (machine and folder) on the plugin server. Then it decides:
  - A path with `block-me` is blocked with a reason.
  - A path with `hold-me` is parked on a request that a person answers (the pattern of the `rc-approvals` recipe).
  - A path that another session recorded first is blocked as a crossing. This decision is an in-memory read of the
    live state of the held thing.

Run it:

```sh
node --disable-warning=ExperimentalWarning --import @earendil-works/pi-roam/v1/testing/register \
  --test --test-concurrency=1 spikes/gate-probe/test/e2e.test.ts
```

Result: 7 of 7 cases pass, 45 s in total on a loaded machine.

## (a) Does a part's `beforeTool` see each built-in `edit` and `write` call, and can it block and park?

**Yes.** Evidence, from the test output (ids and folders shortened):

| Case | What the hook recorded |
| --- | --- |
| Main conversation, `edit` and `write` | `{"tool":"edit","path":"a.ts","conversation":"1","parent":null,"machine":"01a2…","folder":"<session folder>"}` and `{"tool":"write","path":"c.ts",…}` |
| A code mode script that calls `tools.edit(…)` | `{"tool":"edit","path":"nested.ts","conversation":"1","parent":"tool:1797…"}`: a nested call carries its parent |
| A subagent (spawned with `pi__subagents__tools__spawn`, its own test model script) | `{"tool":"edit","path":"sub.ts","conversation":"20","parent":null}`; the main conversation is `"1"` |

- `call.name` is `edit` or `write` in all three cases. `call.arguments.path` is the path as the model wrote it. It can
  be relative, so the hook must resolve it against the location of the conversation.
- The hook API (`HookApi`) has no working folder. The location comes from the open harness:
  `self.registry(SessionHarness).value.location(conversationId, context)` answers `{ machine, folder }` for the
  conversation, a subagent included.
- **Block.** `{ block: "<reason>" }` stops the call, and the file stays unchanged. The agent gets the reason as an error
  tool result in this exact form:

  ```text
  <harness>
  [error] Tool call blocked: probe: blocked edit block-me.ts
  </harness>
  ```

- **Park.** The hook raises a `notice: false` request from the call (`raiseAsAgents` with `withRequestInvocation`) and
  returns `{ sleep: { signals: [RequestSettled.key(request)] } }`. The file does not exist while the call waits. The
  request card is in the conversation under the call, and the request is in the owner's Inbox. After the answer
  `{ allow: true }` the call runs and writes the file. The hook records the call one time only, because a memo of the
  task (`api.memo`) marks it. The hook runs again on each wake.
- **Cost on the hot path.** The in-memory lookup took 0.04 ms to 0.1 ms in all runs, with one first call at 3.2 ms.

Limit: an `edit` through `bash` (`sed -i`) does not pass this hook. The gate is advice.

## (b) Can the plugin server run a program on the machine of the session?

**Yes.** A method of the probe kind on the server calls `reachMachine(things, keep, session, machine, ctx)` with the
machine that the hook recorded, then `at.env.exec(argv, { cwd, timeout, onOutput }, ctx)` with an argument array:

| `argv` | Result |
| --- | --- |
| `["node", "--version"]` | exit 0, `v26.15.1` |
| `["pwd"]` | exit 0, the folder of the session |
| `["fallow", "--version"]` | not ok: `spawn_error: spawn fallow ENOENT` (Fallow is not installed on that machine) |

The third row is the signal for the state "Fallow is not installed". The program runs as the server's process on the
machine, with no shell.

## (c) Does state on the plugin server reach two sessions live?

**Yes.** Session X writes `shared.ts`. Its hook records the path on the server. Then session Y calls `edit` on
`shared.ts`. The gate of Y reads the live state of its held thing in memory, finds the path of X and blocks:

```text
<harness>
[error] Tool call blocked: probe: crossing on shared.ts, seen in session 01a2…
</harness>
```

No poll and no CLI run happen in the hook. The server pushes the state to each holder.

## (d) Can Fallow 3.59.1 tell a contract change from a body edit?

**No.** Measured on the demo project `demo/harbourline` with `fallow audit --base HEAD --brief --format json`:

| Edit of `packages/payments/src/refund.ts` | `decisions` | `impact_closure.coordination_gap` |
| --- | --- | --- |
| New parameter: `quoteRefund(booking, legs)` | 1 decision, "changes export (quoteRefund) imported by 4 files" | 4 consumer files |
| Body only: a constant changes from 0.1 to 0.12 | the same text | the same 4 files |

The JSON has no field with the old and the new signature (`graph_facts`: `exports_added`, `api_width_delta`;
`deltas`: added public API, boundaries, cycles, dependencies). One run took 0.3 s to 0.6 s on this small project.

Consequence for the plugin: all Fallow output goes through one adapter (`fallow/contract-source.ts`). Without a
contract delta, the plugin says that it needs a newer Fallow and raises no crossing for an edit of a shared file.

### With the contract deltas of fallow-rs/fallow#7200

That change adds `deltas.contract_deltas` to the brief, with the arrays `changed`, `added`, `removed` and `incomplete`.
It was open when this record was written, so details can change. Measured on `demo/harbourline` with commit
`bbbf35bd6`:

| State of the work tree | Result |
| --- | --- |
| New parameter on `quoteRefund` | 1 entry in `changed`, with both signatures and 4 consumers |
| Body only | Four empty arrays |
| New parameter, and an edit in the consumer `refund-dialog.tsx` | 1 entry in `changed`, with 3 files in `consumers` and 1 in `consumers_in_diff` |
| `refund.ts` deleted | 1 entry in `removed`, with its consumers |
| No file changed | Four empty arrays |

A consumer that is in the diff itself is in `consumers_in_diff`. The plugin reads both lists: without the second one,
the crossing would go away at the edit that it is about. An earlier commit (`7a9fa7e6e`) did not have that list, so the
plugin ran one more brief for each changed file. Now one brief is sufficient.

The plugin looks for the field, not for a version number: the build above still reports version 3.59.1. A missing field
means that the installed Fallow is too old.

This Fallow refuses `fallow workspaces` with exit code 2. Its error is JSON on stdout, not on stderr. The plugin uses
`fallow project workspaces`. The stand-in of the demo refuses each command and flag that it does not know, as the real
program does. `test/commands.test.ts` runs each command of the plugin against the stand-in or against `FALLOW_BIN`.

## Decisions from the spikes

1. The gate is a part of the settings kind (`thingHarness`), so it is installed while the agents hold the settings.
2. The hook does no CLI run. It reads a crossing index from the live state of the held settings thing.
3. The hook reports the claim (tool, path, conversation, location) to the server, one time per call.
4. The server runs Fallow on the machine of the session with `reachMachine` and `env.exec`, with an argument array.
5. A missing `fallow` (spawn error) is the "Fallow is not installed" state.
