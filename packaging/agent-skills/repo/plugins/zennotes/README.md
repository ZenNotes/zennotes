# ZenNotes

Skills for working in a [ZenNotes](https://zennotes.org/) vault from an AI agent.

| Skill | Use it for |
| --- | --- |
| `zennotes-vault` | Finding the vault, its folders and the rules for changing it |
| `zennotes-markdown` | Writing notes: links, embeds, callouts, tags, math, diagrams |
| `zennotes-tasks` | Tasks with due dates, planned days, repeats and reminders |
| `zennotes-databases` | Databases: rows, typed fields, table and board views |
| `zennotes-workflows` | Drafting workflows that tidy and summarise the vault |
| `zennotes-cli` | The `zn` command line, on a folder or a self-hosted server |

Install it in Claude Code with:

```text
/plugin install zennotes --marketplace ZenNotes/agent-skills
```

Other agents are covered in the
[repository's README](https://github.com/ZenNotes/agent-skills#install).

The skills work on the vault's files. `zennotes-cli` needs
[`zn`](https://github.com/ZenNotes/tui) on the machine the agent runs on. Nothing here
needs the ZenNotes desktop app to be running.

A skill sends nothing anywhere by itself. Whatever notes an agent reads become part of
its conversation, under that agent's privacy policy.

Privacy policy: [zennotes.org/privacy](https://zennotes.org/privacy). Support:
[ZenNotes/zennotes issues](https://github.com/ZenNotes/zennotes/issues) or
[adib@lumarylabs.com](mailto:adib@lumarylabs.com).
