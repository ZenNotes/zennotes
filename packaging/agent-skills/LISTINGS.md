# Listing the plugin in each agent's directory

What to do, in order, to get the `zennotes` plugin listed where Obsidian's is, with the
answers drafted. Each vendor's rules were read again on 2026-12-01 and compared with the
files in `repo/`. Rules change: read the linked page once more before submitting, and
say here what changed.

Every submission is an act on one of Adib's accounts and is his to make or to hand over.

## Status, 2026-12-02

| Directory | State |
| --- | --- |
| Repository | `ZenNotes/agent-skills` public, release `0.1.1` (Latest) with `zennotes-gemini.tar.gz`, topic `gemini-cli-extension` |
| Privacy page | zennotes.org/privacy is live and names Lumary Labs LLC; both READMEs link it with a support contact |
| Gemini CLI | Listed by topic; the archive passes `gemini extensions validate` |
| Hermes | Pull request NousResearch/hermes-agent#162984, pinned at the `0.1.0` commit, `hermes plugins validate` passed. A new commit means a new pull request, so it stays on `0.1.0` (the skills are the same) |
| Cursor | Application submitted on cursor.com/marketplace/publish, contact adib@lumarylabs.com |
| Grok and Grok Bot | Submitted on grok.com/marketplace/submit-a-plugin after three eval cases passed in the Grok CLI |
| Antigravity | Partner form submitted; `agy plugin validate --strict` passes at `0.1.1`, and `agy plugin install` from the repository works |
| Claude | Submitted on claude.ai/directory/manage; in the security scan. Auto-publish of later versions is off |
| Kiro | Submitted on kiro.dev/powers/submit; Kiro writes back only if it takes the listing |
| OpenAI | Lumary Labs LLC verified. `0.1.1` uploaded as a draft, not submitted. Blocked by OpenAI: "We are not accepting more skills-only submissions at this time." Also wants a terms of service URL (zennotes.org has none); its privacy policy check could not finish and offers a human review instead |

## Before any of them

1. ZenNotes 2.96.0 is released. The skills describe what ships in it.
2. `ZenNotes/agent-skills` exists and is public, pushed from `repo/` file for file. Never
   `ZenNotes/skills`: that name belongs to a private repository.
3. A release tagged `0.1.0` (the manifests' version, with no `v`) is published and marked
   Latest. The workflow attaches `zennotes-gemini.tar.gz` to it and refuses a tag that is
   not the version.
4. `zennotes.org/privacy` names the publisher and covers the apps and the website, not
   only the iPhone app. On 2026-12-01 it read as the iPhone app's policy with no legal
   entity named. OpenAI checks that the page names the same publisher as the submission,
   and Claude's and Cursor's terms ask for a privacy policy where one applies. This is a
   website change and its wording is Adib's.

From step 2 on, every agent can install with no approval, from the README's commands.
The listings below add discovery, not access.

What passes today, run on this machine against `repo/`:

| Check | Result |
| --- | --- |
| `claude plugin validate` on the marketplace and on `plugins/zennotes` (Claude Code 2.1.332) | Passed, nothing to report |
| `hermes plugins validate plugins/zennotes` | Passed |
| `gemini extensions validate` on the unpacked release archive | Passed |
| `agy plugin validate --strict plugins/zennotes` | Not run: `agy` is not installed here |
| OpenAI's upload validation | Not run: it happens in their portal |

## Order

Claude, then Cursor with Grok Bot, then Hermes, then OpenAI, then Gemini, Antigravity and
Kiro. OpenAI comes late because it waits on the privacy page and on identity
verification.

## 1. Claude

- **Where:** claude.ai/directory/manage, Submit new, Plugin bundle. Rules:
  https://claude.com/docs/plugins/submit.md and
  https://claude.com/docs/plugins/pre-submission-checklist.md
- **Who:** a paid plan. On a Team or Enterprise plan, an Owner.
- **Needs first:** the GitHub account connected on claude.ai, with push access to the
  repository.
- **Review:** an automated check and a security scan, then a person for a new listing.
  Every later version gets the automated part again. No time is stated.

| The form asks | Answer |
| --- | --- |
| Repository | `ZenNotes/agent-skills` |
| Plugin path | `plugins/zennotes` |
| Branch or tag | Leave empty: the default branch |
| Listing details | Read from `.claude-plugin/plugin.json` and the plugin's README. Nothing to type |
| Does it read or store personal data? | No. The plugin is instructions only, with no code, no server and no network access of its own. An agent following them reads and writes Markdown files in a folder the user chose, on the user's machine |
| Does it send data to services other than its declared connectors? | No |
| How long does it keep data? | It keeps none |
| Is it intended for under-18s? | No |
| Contact email | The address reviewers should write to |
| How new versions arrive | GitHub push webhook |
| Auto-publish passing versions | Off for the first listing |

The four acknowledgements at the end are not published anywhere: read them when they
appear. The data answers above are drafts for Adib to confirm, since he is the one
attesting to them.

Two things a reviewer may stop at, and what is true of each:

- The command line skill says a server token is read from `ZENNOTES_REMOTE_TOKEN`. The
  checklist holds for review a plugin that reads a credential from the environment and
  sends it to a server. Here the server is the user's own self-hosted ZenNotes server,
  the token is one they made for it, and the skill tells the agent never to write it to
  a file or a command line.
- The name matches a known brand. It is ours: the repository is in the ZenNotes
  organisation and the website is zennotes.org.

## 2. Cursor, and Grok Bot

Cursor's plugin documentation now redirects to xAI's Grok Build documentation, and one
form asks which directories to list in.

- **Where:** cursor.com/marketplace/publish (its fields load in the page and could not be
  read from outside) and grok.com/marketplace/submit-a-plugin (the fields below). Rules:
  https://docs.grok.com/build/agents-window/plugins and
  https://cursor.com/marketplace-publisher-terms
- **Needs first:** the public repository with the logo committed. Open source under a
  permissive licence (MIT is), and free.
- **Review:** by hand, for the first listing and for every update. No time is stated.

| The form asks | Answer |
| --- | --- |
| First name, last name, work email | Adib's |
| Organization | ZenNotes |
| Organization handle | `zennotes` |
| MCP server URL or public GitHub repository | `https://github.com/ZenNotes/agent-skills` |
| Logo URL | `https://raw.githubusercontent.com/ZenNotes/agent-skills/main/plugins/zennotes/assets/icon.png` |
| Website | `https://zennotes.org` |
| What it does (600) | See below |
| Where should it be listed? | Cursor and Grok Bot |
| How to test it (600) | See below |
| Tested locally, and the Publisher Terms | Tick only after installing it in Cursor from the public repository |

What it does:

> ZenNotes is a Markdown notes app whose vault is a folder of plain files. This plugin gives an agent six skills for working in that folder the way the app reads it: where things live in a vault, ZenNotes Markdown (links, callouts, math, diagrams), tasks with due dates, repeats and reminders, databases with typed fields and board views, workflows written as drafts for the user to switch on, and the zn command line. Skills only: no MCP server, no code that runs by itself, no network access. Free, MIT licensed.

How to test it:

> 1. Make a folder with a few .md files, or install ZenNotes from zennotes.org and use its vault. 2. Install the plugin and open that folder. 3. Ask: "Add a weekly repeating task to today's note, due Friday." The agent writes a task line with a due date and a repeat rule. 4. Ask: "Find my notes about the current project and list their open tasks." 5. Optional: install the zn command line (brew install zennotes/tap/zn) and ask the agent to run "zn vault info --json". No account or sign-in is needed.

Not verified: whether ticking Grok Bot is all its listing takes. Obsidian's Grok Bot page
says "Published by Obsidian on the Cursor Marketplace", and no xAI page describes the
step. The icon has transparent corners; the form asks for a square image "on a
background plate", which may mean an opaque square.

## 3. Hermes Agent

- **Where:** a pull request to `NousResearch/hermes-agent` adding one file,
  `plugin-catalog/zennotes.yaml`. Rules:
  https://hermes-agent.nousresearch.com/docs/developer-guide/plugins/catalog-submission
- **Who:** the repository's owner or a major contributor.
- **Review:** their CI clones the pinned commit and runs `hermes plugins validate`, then a
  maintainer reads it.

The entry, with the commit filled in at the time. A tag is refused: it has to be the full
40 characters. Compare it with `plugin-catalog/obsidian.yaml` there before opening the
pull request, since that one was accepted.

```yaml
name: zennotes
repo: ZenNotes/agent-skills
sha: <the full commit the 0.1.0 release points at>
subdir: plugins/zennotes
title: ZenNotes
description: Work in a ZenNotes vault. Write notes, tasks, databases and workflows the way the app reads them, and drive the vault with the zn command line.
maintainer: ZenNotes
tier: community
category: tools
version: "0.1.0"
docs_url: https://zennotes.org/docs
capabilities:
  provides_tools: []
  provides_hooks: []
  provides_middleware: []
  requires_env: []
```

The pull request has to say what the plugin does, which Hermes surfaces it uses, and
anything risky:

> Adds ZenNotes to the catalog. ZenNotes is a Markdown notes app whose vault is a folder of plain files. The plugin is six Agent Skills and nothing else: no tools, hooks, middleware or Python, and no environment variables it requires. The skills teach the vault's layout, ZenNotes Markdown, tasks, databases, workflows and the zn command line. Nothing in it runs by itself. One skill tells the agent how to run the user's own zn command line if it is installed, and says to read a self-hosted server's token from the environment and never write it down.

Not verified: their written rule asks for a `plugin.yaml`, and the two accepted portable
plugins looked at (Obsidian, hashtree) have none. `hermes plugins validate` passes on
ours without one.

## 4. ChatGPT and Codex

- **Where:** platform.openai.com/plugins, Upload new or existing plugin, Create plugin,
  **Skills only**. Rules: https://developers.openai.com/plugins/deploy/submission
- **Who:** an owner of the OpenAI organisation, with identity verification done as an
  individual or a business. The directory shows the verified name.
- **Needs first:** the privacy page fixed (step 4 at the top).
- **Review:** the upload is validated, the skills are scanned, the public addresses must
  load and name the same publisher, then "Submit for review". Feedback comes by email.
  After approval, "Publish plugin". One review at a time, no time stated.

What to upload: `dist/zennotes-openai.zip`, built by `repo/scripts/package-openai.sh`. It
holds the one manifest written for OpenAI and none of the other agents'. Everything on
the listing is read from that manifest; there is nothing to type but the attestations,
whose wording is not published.

The plugin is marked as needing a local executor, so it is listed for the ChatGPT desktop
app only. Test a clean install there before submitting.

Not verified: whether the portal takes `requires_local_executor` without a word from an
OpenAI representative (their page says to contact one if it is refused), and whether the
GitHub issues address is accepted as the support link.

## 5. Gemini CLI

Nothing to submit. Their crawler lists a public repository that has the topic
`gemini-cli-extension` and a release with the archive.

1. Check the `0.1.0` release carries `zennotes-gemini.tar.gz` and nothing else.
2. Add the topic `gemini-cli-extension` under About on the repository.

Their documentation says Gemini CLI was replaced by the Antigravity CLI on 2026-06-18 for
free and Google One accounts, so this listing reaches fewer people than it did.

## 6. Antigravity

- **Where:** the partner form linked from https://antigravity.google/docs/build-plugins/
- **Needs first:** `agy plugin validate --strict plugins/zennotes` with no errors. It has
  not been run: install `agy` and run it before filling the form.
- **The form:** its first page asks for an email. The later pages could not be read.

## 7. Kiro

- **Where:** https://kiro.dev/powers/submit/

| The form asks | Answer |
| --- | --- |
| Resource type | Power |
| First name, last name, email | Adib's |
| Organization | ZenNotes |
| Use case (3 to 4 words) | Markdown notes and tasks |
| Public GitHub repository URL | `https://github.com/ZenNotes/agent-skills/tree/main/plugins/zennotes` |
| Logo | `repo/plugins/zennotes/assets/icon.png` |
| Domain or problem description | The "What it does" text above |

Kiro writes back only if it wants the listing.

## 8. Copilot, OpenCode and the rest

Nothing to submit. `npx skills add https://github.com/ZenNotes/agent-skills` finds the six
skills by searching the repository, and skills.sh ranks by installs.

## After a listing goes live

- Add the agent's row to the website's Connectors page. It lists an agent only once its
  row works.
- Add the "Copy command" row for it in Settings → Connectors.
- A new plugin version is `repo/scripts/bump.sh`, a push, and a release tagged with the
  version. Claude picks it up from the push; Cursor reviews it again; Hermes needs a new
  pull request with the new commit; OpenAI needs a new upload.
