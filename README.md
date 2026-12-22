# Fallow Commons

Fallow Commons is a plugin for Pi Roam. It shows when the change of one coding session reaches the work of another session, before the edit.

Session A changes the parameters of an export. Session B is about to edit a file that calls this export. Fallow Commons holds the edit of B one time, before it runs, and shows both sides: the old and the new contract of A, and the call of B. Then the agent or a person decides:

- **Adopt their contract.** The agent of B gets the new contract and writes the call again.
- **Ask the owner.** The person of session A gets the question in the Inbox.
- **Proceed on the old contract.** The edit goes on, and the board keeps the crossing in view.

A decision counts for one contract. When A changes the contract again, B gets the newest one, or the gate holds the edit again.

After B gets the contract and changes the file, both sessions show that they are aligned, and which session lands first. Fallow knows that B changed the file after it got the contract. It does not know that the new call is correct: your type check and your tests do that.

![The strip board during a crossing](docs/screenshots/board-crossing-desktop-light.png)

Status: phase 1, not released.

## What you need

- Pi Roam 1.11 or later.
- Fallow on the `PATH` of the machine where the sessions run, in a version that writes `contract_deltas` in `fallow audit --brief`. No released version of Fallow does this yet. The work is in [fallow-rs/fallow#7200](https://github.com/fallow-rs/fallow/pull/7200). With an older Fallow, the board says that it needs a newer version, and the gate does not hold an edit.
- A git repository with TypeScript or JavaScript.

## What it adds

| Where | What |
| --- | --- |
| Side pane "Commons" | The strip board. Each session is a strip in one of three bays: Crossing, Working, Clear to land. |
| Session | A card below the held edit, when the gate asks a person. The same card is in the Inbox. |
| Below the message box | A chip with the state of the session, for example "1 crossing" or "Aligned, lands 1st". The coding app of Pi Roam 1.11 has no session header. An app that has one shows the chip there. |
| Agent tools | `reach`, `crossings`, `rules` (the output of `fallow guard`) and `brief`. |
| Settings | The gate (tell the agent, ask a person, off), the ref to compare with, Private sessions, and each agent tool. |

Add a Commons to a project to start. The sessions of that project are then in it.

## The limits

- **The gate is advice. It is not a security boundary.** It sees the `edit` and `write` tools only. An agent can still edit through the shell.
- **The gate fails open.** If it has an error, or has no answer after 800 ms, the edit goes on. An answer that comes later has no effect. The gate tells one time about each contract, and then lets the edit pass.
- **"Aligned" is not "correct".** It says that the agent changed the file after it got the new contract. The held call sent again does not count, but any other edit of the file does.
- **The gate runs no command before an edit.** The plugin reads the root of a work tree when the model starts to work. When an edit comes before that answer, the gate waits for it for 500 ms at most, and then the edit goes on.
- **A question to the owner ends after 15 minutes.** The edit then goes on. The question can stay in the Inbox for that time, also when nobody waits for it. Its answer then decides nothing.
- **The reach comes from the syntax of the code. It is not a proof.** When Fallow cannot compare a contract, for example because a return type is inferred, the board lists the export under "Fallow cannot tell". Such an export never holds an edit.
- **Private sessions stay out** until an Editor switches them on. Then the board shows them without names, paths or contracts. A crossing with a Private session shows only that it exists, and the only choice is to ask its owner. Three limits stay: when another session uses the same export, a reader can guess the file of the Private session. An agent can test if a path that it knows is in the reach of a Private change. The `brief` tool shows the whole work tree, so also the changes of a Private session in the same work tree.
- **A change needs a session.** The plugin gives a change to the session that wrote the file with `edit` or `write`. A file that an agent changes or deletes through the shell only has no session, so it holds no edit.
- **Folders that Fallow leaves out have no reach.** By default these are `build`, `dist` and `coverage`.
- The plugin writes nothing to your repository. Fallow keeps its cache in `.fallow`. Add this folder to `.gitignore`.

## Demo

The demo starts a Pi Roam server on `127.0.0.1` in a temporary folder, with the fictional monorepo "harbourline", two people, three sessions and a test model. It needs no account and no model provider.

```sh
npm ci --ignore-scripts
npm run demo              # open the link, and answer the crossing in the browser
npm run demo -- --play    # answers by itself and ends
```

The demo uses a small stand-in for Fallow, which reads its answers from a file. To use a real Fallow that has contract deltas:

```sh
FALLOW_BIN=/path/to/fallow npm run demo -- --play
```

## Development

```sh
npm run check       # TypeScript, Biome and the plugin rules of Pi Roam
npm test            # unit, server and end-to-end tests
npm run test:page   # page tests at desktop and phone size
CHROMIUM_BIN=/path/to/chrome npm run test:browser   # the size of the buttons on a phone
```

`FALLOW_BIN` works for `npm test` too. `CHROMIUM_BIN=/path/to/chrome npm run demo -- --shots` writes the screenshots again.

- [Design](docs/design.md) and [prototypes](docs/prototypes/). Direction C, the strip board, is the approved direction.
- [Measurements](docs/measurements.md): what meets its target, and what does not yet.
- [Results of the spikes](docs/spikes.md)

Fallow Commons is not an official Earendil product.

## Licence

[MIT](LICENSE)
