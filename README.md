# Fallow Commons

A plugin for [Pi Roam](https://www.npmjs.com/package/@earendil-works/pi-roam). It shows when the change of one coding session reaches the work of another session, before the edit.

![The strip board during a crossing](docs/screenshots/board-crossing-desktop-light.png)

Session A changes the signature of an export. Session B is about to edit a file that uses this export. Fallow Commons holds the edit of B one time and shows the old and the new signature. You choose who decides:

- **Tell the agent** (the default). The agent of B gets the new signature and goes on.
- **Ask a person.** The edit waits for one of three answers: use the new signature, ask the owner of the change, or keep the old signature.
- **Off.** Edits never wait. The board still shows the crossings.

One edit can use several changed exports. It then waits one time for each session that changed them.

## Install

You need:

- Pi Roam 1.11 or later, with Node.js 26.15.1 or later.
- A git repository with TypeScript or JavaScript and at least one commit.
- [Fallow](https://github.com/fallow-rs/fallow) 4.0.0 or later. This is the first version that reports changed signatures. **It is not on npm yet.** With an older version the board shows who edits what, but it finds no crossings.

1. Install the plugin in a Pi Roam that runs:

   ```sh
   pi-roam plugin install git:github.com/fallow-rs/fallow-roam
   ```

2. Install Fallow on the machine where the sessions work: `npm install --global fallow`. The plugin runs only the `fallow` on the `PATH`, never one from the project.
3. In Pi Roam, open the actions of your project (`…`), select **New…** and then **Commons**. All sessions of the project are then in it.
4. Open **Commons** in the side pane of a session.

The settings of the Commons are in the settings of the project. There you choose the gate, the branch that sessions merge into, Private sessions and the agent tools. Without a branch in the settings, the plugin uses the default branch of the repository.

## What it adds

| Where | What |
| --- | --- |
| Side pane "Commons" | The strip board. Each session is a strip: in a crossing, working, or ready to merge. |
| Session and Inbox | A card for an edit on hold, when the gate asks a person. |
| Below the message box | A chip with the state of the session, for example "1 crossing" or "Merge after A". |
| Agent tools | `reach`, `crossings`, `rules` (the project rules from `fallow guard`) and `brief`. |

## How it works

1. A session writes a file with `edit` or `write`. The plugin waits 1.5 seconds for more edits. Then it runs `fallow audit --brief` in the work tree.
2. Fallow compares the exports with the base branch and lists the files that use each changed one.
3. When another session is about to change one of these files, the gate finds it in memory. It runs no command before the edit.
4. The board says which session to merge first. The session that made the change goes before the sessions that use it.

Sessions can share one work tree or have a work tree each. With a work tree each, the agent of B learns that the change comes with the merge and that it must not use it yet. A change that is merged stays new for each session that began before the merge.

## The limits

- **The gate is advice. It is not a security boundary.** It sees the `edit` and `write` tools only. An agent can still edit through the shell.
- **The gate fails open.** If it has an error, or has no answer after 800 ms, the edit goes on.
- **"Followed" is not "correct".** It says that the agent changed the file after it got the new signature. Your type check and your tests say whether the code is right.
- **Fallow reads the syntax of the code.** The list of affected files is not a proof. When Fallow cannot compare a signature, for example because the return type is inferred, the board says "Not sure". Such an export never holds an edit.
- **A new name for a parameter counts as a change,** also when no caller must change.
- **A question to the owner ends after 15 minutes.** The edit then goes on.
- **A change needs a session.** The plugin gives a change to the session that wrote the file with `edit` or `write`. A file that an agent changes only through the shell has no session, so it holds no edit.
- **Folders that Fallow leaves out are not checked.** By default these are `build`, `dist` and `coverage`.
- **Private sessions stay out** until an Editor includes them. Then the board shows them without names, paths or code, and the only choice for a crossing is to ask the owner. Three limits stay:
  - When another session uses the same export, a reader can guess the file of the Private session.
  - An agent can test if a path that it knows is affected by a Private change.
  - The `brief` tool shows the whole work tree, so also the changes of a Private session in the same work tree.
- **The plugin runs only the Fallow on the `PATH`** of the machine. It does not run a Fallow that is installed in the project, because a repository can bring its own program there.
- The plugin writes nothing to your repository. Fallow keeps its cache in `.fallow`, which git ignores.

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

- [Design](docs/design.md) and [prototypes](docs/prototypes/), from before the first release. The words in the interface changed after that.
- [Measurements](docs/measurements.md): what meets its target, and what does not yet.
- [Results of the spikes](docs/spikes.md)

Fallow Commons is not an official Earendil product.

## Licence

[MIT](LICENSE)
