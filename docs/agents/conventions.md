# Conventions

## Conventions

- Biome, with tabs and single quotes. Run `./node_modules/.bin/biome check
  --write` before committing, and `bunx biome ci` must pass, as in CI.

- A repository script is a TypeScript file run by Bun, with Bun Shell, not a
  `.sh`.
- **Imports carry no extension**: `from './repository'`, not
  `'./repository.js'`. Every tsconfig here resolves as a bundler does, and
  Bun runs the specs the same way. The READMEs' examples carry none.
  Bun writes each relative import of an emitted `.d.ts` with its `.js`, which
  a consumer under `nodenext` needs (without it every name re-exported
  through it vanishes, TS2305), and `build.ts` fails on one that lacks it.
- **A package's `README.md` is its package page.** It is read by someone who
  has never seen this repository: organize it by section, with a copy-paste
  example each, an **API** section and a **Traps** section, and never name a
  private application.
- Specs live next to the code they test (`*.spec.ts`), and files are
  organised in folders by role (`errors/`, `pagination/`, `pg/repository/`…),
  not flat.
- **A package keeps its own errors.** `@softistx/drizzle` throws `DataError` and
  its subclasses; it depends on no exception package.

- **The verb says what the function does.** `define*` describes and touches
  nothing (`defineCollection`, `defineIndex`, `defineMongo`,
  `defineMigration`); `get*` and `bind*` attach to a live client without
  reaching the server (`getCollection`, `bindIndex`); `connect*` opens it
  (`connectMongo`). `create*` assembles an object and does **no** I/O:
  `createRepository`, `createSearchSync` and `createContext` are all
  synchronous. `open*` is the wiring's `connect*`: `openMongo` and `openRedis`
  are `async`, take what `defineMongo` and `defineRedis` described, and open
  the clients. (`createKit` was an `async` `create*`, kept on 2026-09-17; the
  rename to `openMongo` ended that exception, so a second async `create*`
  has no precedent left.)

### The plugin for apps: changed in the same pull request

`plugins/` is not a package folder and the repository is not a marketplace:
`plugins/nxgt-data/` is the app-facing plugin, listed by the softistx/plugins
catalogue through a `git-subdir` source. It holds the skill `use-nxgt-data`
(which package for which need, the peers, the contracts, the traps), its
generated `references/packages.md`, and the agent `nxgt-data-upgrade-assistant`
(upgrades an app from the CHANGELOG). It has no `version`: it follows the
commits. It points at the README and `docs/` each package ships and copies
nothing.

**A PR that changes a package's public surface (an API, an export, a peer, an
error or a trap) updates its docs and this plugin in the same PR.** A change to
a package manifest or to a page of its `docs/` is followed by
`bun run plugins:index`; `scripts/plugin-manifests.spec.ts` (run by
`bun test ./scripts/`) fails when `references/packages.md` is stale. A new
package or subpath is a row of the skill's table and a line of its Traps list.
