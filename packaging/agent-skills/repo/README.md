# ZenNotes agent skills

Skills that teach an AI agent to work in a [ZenNotes](https://zennotes.org/) vault: how
the vault is laid out, how notes, tasks, databases and workflows are written, and how to
drive it all with the `zn` command line.

They follow the [Agent Skills specification](https://agentskills.io/specification), so
they work in any agent that supports skills.

A skill sends nothing anywhere by itself. When an agent uses one, the notes it reads
become part of that conversation and are processed by the model you chose. Check your
agent's privacy policy before pointing it at a vault with sensitive notes.

## Install

### From the ZenNotes desktop app

Settings, Connectors, Agent skills: choose **Install** beside your agent. ZenNotes
copies the skills into that agent's skills folder and keeps its copy up to date. Use
either this or one of the ways below, not both, or the agent sees every skill twice.

### Claude Code

Inside a Claude Code session, in one step:

```text
/plugin install zennotes --marketplace ZenNotes/agent-skills
```

Or from a terminal:

```sh
claude plugin marketplace add ZenNotes/agent-skills
claude plugin install zennotes@zennotes
```

Later, `claude plugin update zennotes@zennotes` brings new skills.

### Codex

```sh
codex plugin marketplace add ZenNotes/agent-skills
codex plugin add zennotes@zennotes
```

Or, after the first line, install ZenNotes from the plugin list in Codex.

### Antigravity

```sh
agy plugin install https://github.com/ZenNotes/agent-skills/plugins/zennotes
```

### Gemini CLI

```sh
gemini extensions install https://github.com/ZenNotes/agent-skills
```

### Hermes Agent

```sh
hermes plugins install ZenNotes/agent-skills/plugins/zennotes
hermes plugins enable zennotes
```

Hermes installs a plugin switched off, which is what the second line is for.

### Kiro

In the IDE, choose Add Custom Power, then import from a repository URL, and give it the
plugin's folder: `https://github.com/ZenNotes/agent-skills/tree/main/plugins/zennotes`.

### Copilot, OpenCode, Cursor and other agents

[npx skills](https://github.com/vercel-labs/skills) asks which agents to install into:

```sh
npx skills add https://github.com/ZenNotes/agent-skills
```

By hand, copy the folders in `plugins/zennotes/skills/` into your agent's skills folder.

## Skills

| Skill | Teaches |
| --- | --- |
| [zennotes-vault](plugins/zennotes/skills/zennotes-vault) | Where things live in a vault, and the rules for changing it safely |
| [zennotes-markdown](plugins/zennotes/skills/zennotes-markdown) | ZenNotes Markdown: links, embeds, callouts, tags, math and diagram fences |
| [zennotes-tasks](plugins/zennotes/skills/zennotes-tasks) | Tasks: states, due dates, planned days, repeats, reminders, task notes |
| [zennotes-databases](plugins/zennotes/skills/zennotes-databases) | Databases: the `.base` folder, typed fields, table and board views |
| [zennotes-workflows](plugins/zennotes/skills/zennotes-workflows) | Workflows: pipelines over notes, always written as drafts |
| [zennotes-cli](plugins/zennotes/skills/zennotes-cli) | The `zn` command line, on a folder or a self-hosted server |

The command line skill needs [`zn`](https://github.com/ZenNotes/tui). The others work
in any agent that can read and write the vault's files. None of them needs the ZenNotes
desktop app to be running.

ZenNotes also has an MCP server, which is a separate install from these skills: see
[the docs](https://zennotes.org/docs).

## This repository is generated

The skills are built in the ZenNotes repository, at
[`packaging/agent-skills`](https://github.com/ZenNotes/zennotes/tree/main/packaging/agent-skills),
partly from the code that defines each format, and tested there against the app's own
parsers. Changes made here are overwritten by the next publish. Open issues and pull
requests in [ZenNotes/zennotes](https://github.com/ZenNotes/zennotes).

## Privacy and support

The skills are instructions only: no code, no server, no network access of their own, and
they collect nothing. ZenNotes' privacy policy, for the apps, the website and these skills,
is at [zennotes.org/privacy](https://zennotes.org/privacy).

For help, open an issue in [ZenNotes/zennotes](https://github.com/ZenNotes/zennotes/issues)
or write to [adib@lumarylabs.com](mailto:adib@lumarylabs.com). ZenNotes is made by Lumary
Labs LLC.

## License

[MIT](LICENSE)
