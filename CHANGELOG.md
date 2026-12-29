## [0.1.1]

### Fixed

- The agent knows that the check runs by itself after an edit. When you ask if the check ran, it reads the result and does not run a Fallow command.
- The heading of a card names a session without a known person by its letter. The name of the session is on a line below it.

## [0.1.0]

### Added

- The strip board: a side pane that shows each session, the files that it changed, the files that its change affects, and the crossings between sessions.
- The gate before `edit` and `write`: it tells the agent the new signature, or asks a person. One hold is for all exports that one session changed and that the edit uses.
- The card for an edit on hold, in the session and in the Inbox: use the new signature, ask the owner, or keep the old one.
- A note to an agent that edited a file before the export changed.
- The merge order of the sessions, on the board and in the chip of the session.
- Work trees: the agent learns whether the change is in its own work tree, comes with a merge, or is merged already.
- Workspaces in a folder of the repository.
- The agent tools `reach`, `crossings`, `rules` and `brief`.
- A demo that plays the scene with a test model.

### Fixed

- Conversations in one session share one approval card for each contract. If the server closes a card without an answer, the gate checks the edit again.
- The board does not say "Ready to merge" while the gate holds an edit of one of the two sessions.
- The mark "From an earlier check" follows the work tree of the change. A good check in another work tree or repository does not remove it. A good check in the same work tree always does.
- The merge order puts a session after the change that it uses, also when that change is of sessions that must merge together.
