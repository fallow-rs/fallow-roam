# Fallow Commons in Pi Roam: design

Status: direction C is approved. The three prototypes are in `prototypes/`: `design-a.html`, `design-b.html` and `design-c.html`. Source paths are relative to the [Pi repository](https://github.com/earendil-works/pi).

## 1. Design direction

**Fallow Commons is an instrument, not a report.** It shows what moves now: who changes which code, what that change reaches, and where two changes meet. It does not show a score.

Five rules follow from that.

1. **The session is the unit.** Roam users think in sessions, not in files or findings. Each row, mark and action belongs to a session.
2. **Say it in the conversation first.** The moment of a crossing is a tool call. The first place a person sees it is under that call, as a Roam request card. The board is the second place.
3. **Look like Roam, sign like Fallow.** All surfaces use Roam components and tokens. Fallow adds one mark (the `f` square in ink and cream from `fallow/assets/icon.svg`) and one visual idea: the ruled strip.
4. **Never colour alone.** A session has a letter, a pattern and a colour. A state has a word and a colour.
5. **State the limits in the interface.** Reach is "a syntactic pointer, not a proof" (the words of the CLI output). The gate is advice. Both sentences are in the view.

The visual reference is the flight progress strip of a control tower and the ruled ledger: hairlines, a thick rule above each group, monospace for paths and counts, no gradient fill, no glow, no icon set. The patterns are hatch, dots and rules, as on a printed map.

## 2. Three directions

All three show the same scene (the crossing on `quoteRefund`) in the same Roam window. They differ in the interaction concept.

| | A: the field | B: the wire | C: the strip board |
| --- | --- | --- | --- |
| Concept | The code is the space. One strip is one file. Claims and reach are marks on the land. | The conversation is the space. Fallow writes in the margin of the transcript and wires two sessions together. | The sessions are the space. One strip is one session. Strips move between bays. |
| Main question it answers | Where in the code do changes meet? | What does this tool call mean for the other session? | Which session can land, and in which order? |
| Roam surface | Side pane, later an app | Request card, transcript entries, a peek pane (`SessionFrame`, `/v1/web/coding`) | Side pane, rail group, later an app |
| Strong point | The best picture for a launch. It shows calm areas too. | No new surface to learn. Native on a phone. | Reads in 3 seconds. Gives the lead an action. Works as a list at 360 px. |
| Weak point | Targets of 11 px. It needs a second list for touch and keyboard. A large repository needs zoom levels. | It shows one crossing, not the project. A person who is in no session sees nothing. | It hides the code structure behind 6 cells. |
| Build risk | High: layout for 20,000 files, wires on resize | Medium: I did not verify that a plugin can add margin notes to the cards of built-in tools | Low: lists and one request form |

### Recommendation: C, with the card of B and the map of A as a later zoom

Take **C** as the flagship view. Reasons:

- **It matches the outcome.** The outcome is "all sessions land on a green main". The bays (Crossing, Decision, Working, Clear to land) are the steps to that outcome. A and B show a problem. C shows the queue.
- **It is the only one that works for a person who is in no session.** Teo, the lead, has the project open on a phone and sees 4 strips.
- **It is a list.** A list has headings, buttons and a reading order. It needs no second accessible view, and it survives a 360 px screen.
- **It is the lowest build risk** and uses only APIs that I found in the source (`sidePart`, `CodingRailSections`, `requestForm`).

Keep from B the two-sided crossing card ("Their contract", "Your call"). It is in all three prototypes already. It is the request card under the held call and in the Inbox. Keep A for phase 4 as the zoom of one crossing: select a crossing on the board, then see its files on the field.

## 3. Information architecture

```
Project (place)
├── Commons settings (thing, configuration)      Settings face of the project
│     gate mode, base branch, owner map, private sessions in or out
├── Commons view                                  session side pane; later an app
│     ├── Crossing bay        pairs of strips, joined; crossing detail
│     ├── Decision bay        strips that wait for a person
│     ├── Working bay         strips with no open item
│     └── Clear to land bay   strips in landing order
├── Decision records (things, content)            listed in the project; mentionable with @
└── Sessions
      ├── header chip          "Clear", "1 crossing", "Aligned, lands 2nd"
      ├── request card         under the held call, and in the Inbox
      ├── transcript entry     the record: "Crossing aligned with <session>"
      └── composer chip        phase 2
Rail, project group "Fallow Commons": Crossings, Decisions, Unclaimed changes
```

Objects and their fields:

| Object | Fields a person sees |
| --- | --- |
| Strip | Letter and pattern, session name, people and agents, state sentence, claim count, reach count, 6 package cells |
| Crossing | Symbol, the two sessions, their contract (diff hunk and path with line), your call, other files in the reach, 3 choices or the result |
| Decision | The question from Fallow, the blast (number of consumers), the owner, the waiting time, the answer |
| Landing order | A number per strip, and one sentence with the cost of the other order |

One term for one thing in all texts: claim, reach, crossing, decision, landing order, strip, bay. No "conflict" (that is git's word), no "issue", no "finding" in this view.

## 4. Key screens

### 4.1 The board (direction C)

- **Head:** project name, one summary sentence ("4 sessions, 1 crossing, 1 decision"), the age of the reach ("Reach is 9 s old").
- **Column heads:** the packages of the project, 3 letters each, above the cells of all strips. A reader scans one column to see who is in a package. With more than 8 packages, the cells show the 8 packages with the most claims and one "+n" cell.
- **Bay:** a thick rule, a name in small capitals, a count. An empty bay shows one quiet sentence, not an illustration.
- **Strip:** closed, it is one row of 46 px. Open, it lists the claim files and the reach files. The whole head of the strip is one button.
- **Crossing:** two strips with a bracket on the left edge in the warning colour. Between them one row with the symbol and a Hide or Show control. The detail is open by default for a crossing that involves the session of the reader.

### 4.2 The request card (all directions)

Under the held `edit` call, and in the Inbox. Title "Crossing on `quoteRefund`". One sentence of cause. Three choices, in this order:

1. **Adopt their contract** (primary). The agent gets the new signature and writes the call again.
2. **Ask Mira.** The plugin sends a note to the other session. The call stays held.
3. **Proceed on the old contract.** The call passes. The crossing stays open and blocks "Clear to land".

A Viewer sees the card without buttons and the sentence "Jonas or another Participant can answer".

### 4.3 States

| State | What the view shows |
| --- | --- |
| Empty: one session in the project | One strip in Working. Sentence: "A crossing needs 2 sessions. Start a second session, and the reach of this one protects it." No demo data. |
| Empty: no crossing | The Crossing bay with "No claim touches another claim or reach." This is the normal state and must look calm. |
| Loading: first run (cold, about 7 s measured) | Strips show at once from the tool hooks with claim counts. The reach number is a dash and the cells show claims only. Head: "Fallow reads the project" with the elapsed seconds. No skeleton shimmer. |
| Stale: an edit after the last run | Head: "Reach is 40 s old" in the warning colour after 30 s. The cells keep the last known reach with a dotted outline in place of the dashed one. A crossing found on stale data has the label "from an earlier reach". |
| Error: CLI not found | One block in place of the bays: "Fallow is not installed on This device." A code line `npm install -g fallow`, and a button "Ask Pi to install it" that puts that request in the composer. The gate is off and says so. |
| Error: run failed or timed out | The last good state stays, marked stale. One line with the exit code, and the command that shows why. The output is in the log of the server only: it can name private files. The gate fails open. |
| Error: old CLI version | "Fallow 3.40 has no review brief. Version 3.57 or later is necessary." The board shows claims only. |
| Monorepo | Cells are workspaces (`fallow project workspaces`). A filter above the bays narrows the board to the workspaces of the reader. The claim list groups files by workspace. |
| Non-TypeScript repository | No reach. The board shows claims from the tool hooks and same-file overlaps only. Head: "Fallow reads TypeScript and JavaScript. This project has 0 such files, so the board shows claims only." For Rust: "Limited mode" until `cargo-fallow` support is verified. |
| Unclaimed changes | A strip without a letter at the end of Working: "3 files changed outside the tools". It lists the files from `git status` that no session claims. |
| Private session on the other side | The crossing shows "a private session" with no name, no path and no code. Choices: "Ask its owner" only. |
| No access to the machine (Read only) | Paths outside the folders of the place show as "1 file outside your folders". |
| Phone | See 4.4. |

### 4.4 Phone (360 to 699 px)

Roam shows one view at a time on a phone, with a strip of tabs above it (`apps/roam/docs/recipes.md:1331`; `SessionStripView`). The board is one such view.

- A strip has two rows: name, people and state on row 1; counts and cells on row 2.
- The column heads stay, because the cells stay right-aligned.
- The crossing detail stacks: their contract above your call.
- The primary choice has a height of 30 px in the prototype. In the product, each button of a card is 44 px high at least. The buttons of Roam are 32 px high, so the plugin sets this height.
- The Inbox is the main entry on a phone. A decision card must work without the board: question, blast, two buttons, a note field.

### 4.5 Settings face

One block on the Settings of the project, under Agent tools, with the Roam switch rows (`switchesPage`, `/v1/web/harness`): the 6 agent tools, then "Gate": Tell once and pass / Ask a person / Off, then "Base branch", then "Owner map" (CODEOWNERS handle to Roam person), then "Private sessions join the Commons": off.

## 5. Interaction

| Action | Result |
| --- | --- |
| Select a strip head | The strip opens in place. Focus stays on the head. |
| Hover or focus a cell | A tooltip names the package and the files of this session in it (product; the prototype has the accessible name only). |
| Select the crossing row | The detail opens or closes. |
| Select a choice | The card shows the result in the same place. No dialog, no toast. |
| Select a path | Opens the file in the Files pane as a pending tab (`useSessionSide().open`, `{ pending: true }`). |
| Select a strip name | Opens that session, if the role of the reader allows it. |
| `@` in the composer | Offers decisions and crossings as mentions (phase 2, `mentionType`). |
| Command menu | "Open Commons", "Show my crossings". |

Keyboard: each control is a native button in reading order. The bays are sections with headings, so a screen reader user can move by heading. No key shortcut of the plugin in phase 1, because Roam owns the single-key space.

Back on a phone: the board is a view, so Back returns to Chat. An open strip is not a Back step.

## 6. Motion

Motion has one job: show that a strip is the same strip after it moved.

| Element | Motion | Duration and curve |
| --- | --- | --- |
| Strip moves to another bay | Translate from the old position to the new one (FLIP) | 380 ms, `cubic-bezier(.2,.7,.2,1)` |
| New mark on the field (A) | The file strip grows from its base | 500 ms, same curve |
| Detail opens | No motion. It appears. | 0 ms |
| Agent works | Roam's own working mark | Roam |
| Crossing appears | No pulse, no shake. The bracket and the warning colour are enough. | 0 ms |

With `prefers-reduced-motion: reduce`, all transitions and animations are off, and a step of the replay applies at once. The prototype has no motion that loops, except the working dot.

## 7. Colour and type tokens

Roam styles with Elanor semantic tokens (`--semantic-*`, used across `apps/roam/plugins/**/**.module.css`). The plugin uses those tokens and no hex value of its own, except the Fallow mark. The prototypes use the neutral variable names of the brief with fallbacks. The table maps both. I did not read the token values: the brand package is not in the clone. The fallback colours in the prototypes are a **guess** from the Fallow Cloud census palette.

| Role | Prototype variable | Elanor token in the product |
| --- | --- | --- |
| Page | `--background` | `--semantic-color-background-canvas` |
| Text | `--foreground` | `--semantic-color-text-primary` |
| Quiet text | `--muted-foreground` | `--semantic-color-text-secondary` |
| Quiet fill, rail | `--muted` | `--semantic-color-background-fill-secondary` |
| Card, strip | `--card` | `--semantic-color-background-surface` |
| Hairline | `--border` | `--semantic-color-border-secondary` |
| Thick rule of a bay | `--foreground` | `--semantic-color-border-primary` |
| Hover | `--accent` | `--semantic-color-background-fill-ghost-neutral-hover` |
| Primary button | `--primary` | `--semantic-color-background-fill-primary` |
| Crossing, held, stale | `--warning` | `--semantic-color-text-warning`, `--semantic-color-border-warning` |
| Refused, error, removed line | `--destructive` | `--semantic-color-text-negative` |
| Aligned, clear, added line | `--success` | `--semantic-color-text-positive` |
| Focus ring, running | `--info` | `--semantic-color-focus-ring`, `--semantic-color-icon-information` |
| Radius | `--radius` | `--semantic-dimension-radius-medium` |
| Session A to D | fixed values in the prototype | `--semantic-color-text-message-sender-1` to `-6`, the colours Roam gives to senders |

Rules:

- **Warning is the only loud colour on the board.** A crossing and a waiting decision use it. Red is for a refused call and a removed line only.
- **Session colour never carries a state.** It marks identity, always with the letter and the pattern.
- **Patterns:** A diagonal hatch, B dots, C horizontal rules, D vertical rules, E cross hatch, F solid. After 6 sessions the letter alone marks the strip.

Type:

| Use | Prototype | Product |
| --- | --- | --- |
| UI text | `--font-sans`, 13 px, line height 1.45 | `--semantic-typography-ui-primary`; the UI font of Roam is the brand sans (`apps/roam/src/web/page.css`) |
| Secondary text | 12 px and 11 px | `--semantic-typography-ui-secondary` |
| Paths, symbols, counts, code | `--font-mono`, 12 px | The mono family of Elanor |
| Bay name | 11 px, weight 600, small capitals with 0.07 em spacing | The same; the only place with capitals |

Spacing follows the Elanor space tokens (`--semantic-dimension-space-padding-*`, `-gap-*`). The prototypes use 4, 6, 8, 10, 12 and 14 px.

## 8. Accessibility

- **Contrast.** Text and its background reach 4.5:1 in both schemes with the fallback colours (inferred from the values; the product takes Roam's tokens, which Roam owns). State colours carry weight 600 at 12 px.
- **Not colour alone.** Session: letter, pattern, colour. State: sentence, colour. Cell: solid, dashed or outlined, plus an accessible name such as "Claim in payments. Reach in web, api. Crossing in web."
- **Structure.** Bays are sections with `h3`. A strip is an `article` with one button (`aria-expanded`, `aria-controls`). The request card is a group with a label.
- **Live regions.** The result of a choice and the replay caption use `aria-live="polite"`. A new crossing in the product uses Roam's notice for the Inbox, not an assertive region.
- **Keyboard.** Tab order is reading order. After a strip opens or a file is selected, focus returns to the control that the person used. The focus ring is 2 px with a 2 px offset.
- **Targets.** Buttons are 28 to 30 px high in the prototypes at desktop density. The product uses Roam's sizes for touch. Direction A has file marks of 11 px, so it has a "Marked files" list with rows of 30 px as the real control. This is one reason against A as the main view.
- **Motion.** See section 6.
- **Zoom and reflow.** The views reflow from 360 to 1600 px with container queries on the pane, not on the window, because a Roam pane can have any width.
- **Language.** All texts go through the messages file of the plugin (`messages.ts`), so Roam's translation flow can take them.

## 9. Prototype notes

- Each file is one document with inline CSS and JavaScript and no remote asset.
- The window is a believable Roam frame: title bar, coding rail with the project group of the plugin, session header with people, transcript with tool cards, composer, and a side pane with tabs.
- "Demo replay" is a prototype control. It is not part of the product. It has 5 steps, a Play button, and arrow keys when focus is inside it. The page opens at step 3, the held call, so a still picture shows the key moment.
- The choices work: "Adopt their contract" moves to step 4 and then to step 5.
- All names, paths and numbers are invented for the fictional project harbourline.
- Checked in a headless browser at 728 px and 390 px (also 360, 1280 and 1600 px), light and dark, all 5 steps, both phone tabs: no horizontal overflow, no element outside the window, no page error and no console message.
