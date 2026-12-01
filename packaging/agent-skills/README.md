# Agent skills

The source of the ZenNotes agent skills: six [Agent Skills](https://agentskills.io/specification)
that teach an AI agent the vault's formats and the `zn` command line, wrapped as one
plugin, `zennotes`, with a manifest for each agent ecosystem. The design is in
[docs/ideas/connectors.md](../../docs/ideas/connectors.md).

`repo/` mirrors the public repository `ZenNotes/agent-skills` file for file. Like
`aur/`, `homebrew/` and `nix/` beside it, this folder is the source of truth and
publishing is a separate push: editing here publishes nothing.

[LISTINGS.md](LISTINGS.md) is the order and the drafted answers for submitting the
plugin to each agent's directory. It is not part of the public repository.

## What is generated and what is written

A skill restates things the code already defines, and a hand-written copy would drift.
So the restating parts are rendered from the definitions, into marked regions:

```text
<!-- generated:workflow-steps -->
...
<!-- /generated:workflow-steps -->
```

| Region | Rendered from |
| --- | --- |
| `archetypes`, `formatting-rules`, `self-check`, `diagram-scaffolds` | Sections of `MCP_SERVER_INSTRUCTIONS`, cut by heading |
| `callout-types` | `CALLOUT_TYPES` in app-core |
| `task-repeat-rules`, `task-remind-rules` | The repeat and reminder parsers in shared-domain |
| `workflow-steps`, `workflow-param-types`, `workflow-events`, `workflow-recipes` | The workflow step registry, events and presets |
| `database-field-types`, `database-filter-ops` | The `FieldType` and `FilterOp` unions |

The generator is `apps/desktop/src/agent-skills/generate.ts`. It lives in the desktop
workspace because that is the one place that can import the MCP instructions, app-core
and shared-domain together.

Everything outside a region is hand-written. Its examples are checked instead: a fence
that states a format carries a marker naming the parser to run it through.

```text
<!-- check:tasks -->
```

`docs/reference/databases-reference.md` shares the database regions and checks.

## Commands

```bash
npm run skills:build        # render every region, then run the checks
npm run test:run            # includes the checks: stale regions and bad examples fail here
```

`apps/desktop/src/agent-skills/agent-skills.test.ts` holds the checks:

- every generated region equals what the code renders today
- every example parses with the app's own parser for that format
- prose claims that matter (checkbox states, status words, the draft rule) hold
- skill names match their folders, cross references resolve, and the manifests agree on
  one version

Change the MCP instructions, a workflow step, a task rule or a field type, and
`test:run` fails until `skills:build` has moved the skills with it.

## Does an agent do the right thing?

The checks above prove the skills say true things. `npm run skills:eval` asks whether
they work: a headless agent gets one plain request per copy of the fixture vault in
`eval/fixture/` (the requests are in `eval/cases.json`), once with the skills and once
without, and each vault is then read back with the app's parsers.

```bash
npm run skills:eval                                    # every case, both arms, Haiku
npm run skills:eval -- --cases database --arms skills  # one case, skills only
```

It is opt-in and outside `test:run`: it needs the `claude` and `zn` command lines and
spends tokens (about ten cents for a full run on Haiku). Every run is isolated from your
own vault, `zn` configuration and MCP servers; the script's header says how. The first
full run, on 2026-11-30, scored 8 of 8 with the skills and 2 of 8 without.

Add a case when a skill gains something an agent could get wrong: a request in
`cases.json`, and a grader of the same id in
`apps/desktop/src/agent-skills/agent-skills.eval.test.ts`. A grader has to fail on the
untouched fixture, which a test enforces.

## Adding to a skill

- New prose: write it. If it shows a format, add a `check:` marker above the fence. A new
  kind of check goes in `CHECKS` in the test.
- A new generated part: add a builder to `REGION_BUILDERS` and put its markers where the
  output belongs.
- A claim about `zn` cannot be checked from this repository, since `zn` lives in
  ZenNotes/tui. Run the command against a scratch vault before writing it down, with
  `ZENNOTES_CONFIG_DIR` pointed at a scratch folder so your own configuration is
  untouched.

## A skill that is waiting for its program

`pending/zennotes-sync` is the skill for `zn-cloud`, the command line that syncs a Cloud
vault where there is no app (`apps/headless`). It is not in `repo/`, so nothing installs
it: the client is not released, and a skill must not teach an agent to run a program
the user cannot get.

It is kept current anyway. Its command table and exit codes are generated from the
client's own table (`apps/headless/src/commands.ts`), and the client's tests fail when
the page falls behind (`apps/headless/src/skill.test.ts`; write it with
`UPDATE_AGENT_SKILLS=1 npx vitest run src/skill.test.ts` in `apps/headless`).

When the client ships: write how to install it where the `<!-- todo:install -->` marker
is, move the folder to `repo/plugins/zennotes/skills/`, add it to the skill lists in
this bundle's README files and manifests, add an eval case, and raise the version. The
same test then checks it where it lands, and refuses a copy left behind in `pending/`.

## Versions

The plugin has its own version, apart from the app's. It changes when the published
files change, not with every desktop release:

```bash
packaging/agent-skills/repo/scripts/bump.sh patch    # or minor, major, x.y.z
```

## Publishing

Not automated, and every step is an outward-facing act that needs the maintainer's
go-ahead at the time.

1. `npm run skills:build` and `npm run test:run` are green.
2. Validate the plugin with the agents' own tools, for example
   `claude plugin validate packaging/agent-skills/repo --strict`.
3. Copy `repo/` over a clone of `ZenNotes/agent-skills`, commit, push.
4. Tag the version and publish a GitHub release. The release workflow attaches the
   Gemini archive; attach nothing else to it.
5. Directory listings (Claude, Cursor, OpenAI, Hermes) are separate submissions. The
   table in the design doc says where each one goes.

The public repository must never be named `ZenNotes/skills`: that name is taken by a
private repository.
