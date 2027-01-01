# Contributing

## Development

```bash
npm install
npm run watch      # then press F5 in VS Code
npm test
npm run lint && npm run typecheck
npm run package    # builds a .vsix, install it with:
code --install-extension code-review-buddy-*.vsix
```

```
src/core      Pure logic: diff parsing, gaps, graph layout, resolving guides
src/adapters  git, gh and the agents
src/review    Review workflow, prompts, cache
src/ui        VS Code views, editors and commands
src/webview   The commit graph, the guide canvas and the agent page
```

`media/logo.png` is rendered from `docs/images/logo.svg` at 256 × 256, because the Marketplace does not accept SVG.

## How explanations are produced

```
hunks   = parse(git diff base head)          # id = hash(path + function + content)
missing = hunks in scope without a note, or an outdated overview
if nothing was ever explained: run automatically
elif missing:                  wait for "Refresh Explanations"

run: write a source snapshot and hunks.diff into a private directory
     continue the review's session with the agent, or start one
     the agent reads the files itself and returns { overview, notes by hunk id }
     a note can quote the line it starts at; line numbers are derived from that
```

- **Refreshing is incremental.** Hunks are identified by content, so a push or a rebase only affects the hunks that really changed. The same conversation continues, which keeps the prompt cache warm.
- **Sessions are kept apart.** Every review has its own working directory and its own conversation. Questions share it, so they wait while explanations or a guide are being written.
- **The repository is left alone.** Snapshots are written with a private index. No worktree, branch, ref or `FETCH_HEAD` is created. Pull request commits are fetched as unreferenced objects.
- **The agent neither draws the guide nor states where notes and callouts belong.** It quotes the code, and every quote is looked up in the reviewed version. A callout of a guide is left out if its quote is not found. A note stays, next to the note before it or at the first changed line.

## Translating the interface

- Texts in the code go through `t` from `src/core/l10n.ts`, in the extension as well as in webviews. The translations are in `l10n/bundle.l10n.<language>.json`, by English text.
- Texts in `package.json` are keys such as `%command.refresh%`. The texts are in `package.nls.json` and `package.nls.<language>.json`.
- To add a language, add both files for it. `test/l10n.test.ts` reports missing and unused texts.
- The default prompts stay in English. They are written for the agent, which answers in the language of `reviewBuddy.explain.language`.

## Adding an agent

Each file in `src/adapters/agents` translates between one CLI and the `Agent` interface: how to start or continue a session, and how to read its answer, steps and session id from the JSON lines it prints.

1. Add the agent to `registry.ts`, and its options to the settings in `package.json`. The configuration page picks it up from there.
2. If the CLI can enforce a JSON schema while the agent uses tools, pass it on. Otherwise use `answerAsText`, which puts the schema into the system prompt and checks the answer.
3. Turn off the user's own instructions, hooks, plugins and MCP servers where the CLI allows it, and update the table in the README.
4. Add a transcript to `test/agents.test.ts`.

## Releasing

Run the [Release](https://github.com/ihciah/code-review-buddy/actions/workflows/release.yml) workflow on the default branch:

| Input        | Default | Meaning                                                                          |
| ------------ | ------- | -------------------------------------------------------------------------------- |
| `bump`       | `minor` | Which part of the version to increase: `minor`, `major` or `patch`               |
| `publish`    | on      | Publish to the VS Code Marketplace. Otherwise, there is only a GitHub release    |
| `prerelease` | off     | Offer it only to users who switched to pre-releases, and mark the GitHub release |

```
check:       the same checks as CI
version:     bump the version, build the .vsix, push the commit and the tag
github:      create the GitHub release with that .vsix
marketplace: publish that .vsix, unless turned off
```

- The Marketplace only knows `major.minor.patch`, so a pre-release takes a version of its own: after the pre-release 0.3.0, the next release is 0.3.1, 0.4.0 or 1.0.0.
- If `github` or `marketplace` fails, choose **Re-run failed jobs**. It hands out the same package. If an earlier job fails, nothing was released: start the workflow again.
- No token is stored. The Marketplace trusts `release.yml` in this repository through a [Trusted Publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension) policy of the publisher.
