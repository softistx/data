# CLAUDE.md

This file exists so Claude Code picks up this repository's agent instructions.
It deliberately holds no guidance of its own.

## Read AGENTS.md first

**[AGENTS.md](./AGENTS.md) is the single source of truth.** What every task
needs is there, and its table names the `docs/agents/` topic file to read for
the rest: layering, the build and the artifact check, tests, releasing and the
deliberate duplications.

## Skills

The skills come from the `nxgt-core` marketplace, enabled in the committed
`.claude/settings.json`: `nxgt-base`, a bundle that brings `nxgt-monorepo`
(`lay-out-a-library-monorepo`), `nxgt-docs`, `nxgt-review`, `nxgt-autonomy`
and `nxgt-economy`; plus `nxgt-workflow` (`large-feature-branch-workflow`,
`write-a-repo-script`) and `nxgt-package` (`create-a-package`,
`release-a-package-change`). `nxgt-docs` brings `keep-docs-current` and the
agents `documentation-auditor`, `documentation-writer`,
`troubleshooting-writer` and `roadmap-keeper`; `nxgt-review` brings
`review-before-a-pr` and the `code-reviewer` agent, which reads
`references/nxgt-data.md`; `nxgt-autonomy` brings `work-autonomously` and the
agents `work-queue-auditor`, `improvement-scout` and `green-bar-verifier`.
They are authored in `softistx/nxgt-core`, under
`plugins/`; nothing is copied here, and there is no local agent.

A skill that is genuinely only about this repository goes in
`.claude/skills/<name>/SKILL.md`.

## Keeping it that way

Add new agent guidance to its `docs/agents/` topic file (or `AGENTS.md` when
every task needs it), never here. This file should only ever
grow content that is genuinely Claude Code-specific.
