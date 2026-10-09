# External usage sources

Orca's rate-limit service reads quota windows for the agents it knows from each
agent's local state, and only for accounts whose credentials live on this
machine. An **external usage source** is a second program on that same machine —
aiuse today — that tracks the same quota. Switched on per source, Orca reads its
figures and merges them under strict precedence: Orca's own reading always wins,
and the source only fills what Orca cannot see. This page is the contract for
that layer: the precedence rules, the settings gate, the wire surface, and how
to add a source.

The code lives in three places:

- the source-facing contract — `src/main/rate-limits/external-sources/`
  (`external-usage-source.ts` for the interface, `external-usage-source-registry.ts`
  for the registry, `external-usage-merge.ts` for the merge policy);
- the service side — `RateLimitServiceExternalSources`
  (`src/main/rate-limits/service/service-external-sources.ts`), one link in the
  service's abstract-class chain, placed below `RateLimitServiceFullCyclePreparation`
  so every full fetch cycle collects and merges external figures;
- the renderer side — Settings → Accounts → **External usage sources**
  (`src/renderer/src/components/settings/ExternalUsageSourcesSection.tsx`) plus two
  status-bar readers (the usage tooltip and provider visibility).

## Precedence

Orca's own fetcher wins. `mergeExternalProviderUsage` only ever fills fields
Orca left empty, or stands in entirely when Orca has nothing to show for the
provider. Concretely:

- **Stand-in.** A source supplies a provider outright only when Orca's own
  snapshot is absent, its status is not `'ok'`, or it carries no window and no
  bucket at all. A snapshot mid-fetch (`'fetching'`) is never touched.
- **A stand-in must itself carry usage.** At least one window or bucket — a plan
  name alone is not usage, and publishing it as `'ok'` would hide Orca's own
  error copy for that provider.
- **Fill-only otherwise.** `session`, `weekly`, `fableWeekly`, `monthly`,
  `buckets`, and `planType` are each copied only where Orca's value is null,
  absent, or empty. If nothing was filled, the snapshot is returned unchanged
  and carries no external marker.
- **Between sources, registry order is precedence.** `getCachedExternalUsage`
  walks `EXTERNAL_USAGE_SOURCES` in order and the first source reporting a
  provider supplies it; later sources do not overwrite it. Registry order is
  also the display order in Settings.
- **A stand-in is dated by read time, not collection time.** `updatedAt` is when
  Orca applied the figures; dating it by the source's own cache timestamp would
  make every window-activation check see the snapshot as stale and refetch
  forever. The true collection time travels in
  `usageMetadata.externalCollectedAt`.
- **`retryAtMs` survives a stand-in.** Orca's own endpoint may still be inside
  an HTTP Retry-After window; the poll gate keeps honouring it.
- **Live readings still win.** The merge runs after the live-Claude statusline
  check, so a fresh statusline reading is gap-filled, not replaced.

The service caches the last good snapshot per source and re-reads every enabled
source once per full fetch cycle, in parallel with the provider fetches. The
collection never rejects, so a broken source cannot fail a fetch cycle. Failure
semantics differ by shape:

- a source that **rejects** (unparseable data, process error) keeps its previous
  snapshot — a transient failure does not blank providers Orca cannot read
  itself;
- a source that resolves **null** (not installed, no cache yet) clears its
  snapshot;
- a source that is **disabled** has its snapshot dropped, so re-enabling cannot
  resurrect figures from before the switch was turned off.

## The settings gate

Each source is off by default behind one boolean `GlobalSettings` key
(`aiuseUsageSourceEnabled` for aiuse). The key is declared in three shared
files, and loading spreads defaults (`normalize-loaded-global-settings.ts`), so
a new key needs no migration:

1. `src/shared/global-settings-types.ts` — the field, with a doc comment
   marking it off by default (explicit opt-in);
2. `src/shared/default-global-settings.ts` — `false` in `buildDefaultSettings`;
3. `src/shared/telemetry-property-schemas.ts` — the key in
   `SETTINGS_CHANGED_WHITELIST`, so settings-changed telemetry can carry it.

Main reads the flags through one resolver,
`setEnabledExternalSourcesResolver` (wired in
`src/main/startup/main-process-account-services.ts`), which filters the registry
by each source's `settingsKey`. The toggle lives in Settings → Accounts →
**External usage sources**, one searchable `Switch` per source. Off means
unread: nothing is fetched and the cached figures are dropped, so borrowed
numbers disappear rather than linger.

## Provenance on the wire and in the UI

Anything a source contributed marks the snapshot:
`usageMetadata.externalSource` is the source id and
`usageMetadata.externalCollectedAt` the Unix-ms collection time
(`src/shared/rate-limit-types.ts`). Both are optional fields on an existing
object — Rule 1 of [remote wire compatibility](./remote-wire-compatibility.md):
safe exactly as long as every reader treats them as optional.

Two renderer readers do:

- the status-bar usage tooltip shows **Via aiuse** beside figures a source
  supplied (`status-bar/tooltip.tsx`);
- `hasExternalUsageSource` (`status-bar/status-bar-provider-visibility.ts`)
  makes a provider with source-supplied figures count as configured for
  status-bar visibility, even when Orca holds no credentials of its own for it.

Mobile crosses no new wire: the host already publishes the full `RateLimitState`
through `accounts.subscribe`, so external-source figures arrive as ordinary
provider slots. Mobile decodes the provider id with `openEnum`
(`mobile/src/components/accounts-snapshot.ts`), so an id an older build does not
know degrades instead of rejecting the snapshot (Rule 4 of remote wire
compatibility). Whether the phone renders those extra providers is the app's
own **Show all providers** preference — see the user doc
(`docs/site/content/docs/agents/usage-tracking.mdx`).

## Rules for a source

1. **Read a cache the tool keeps itself.** Orca refreshes usage on a timer (15
   min by default, faster on window activation) — never trigger a long live
   collect on that cadence. If the tool has no cache, gate any live call
   behind a freshness interval at least as long as the tool's own.
2. **Respect the tool's own freshness policy.** Do not sample before the tool
   considers its own data stale.
3. **"Not installed" is `null`, never a rejection.** `fetch` resolves null when
   the source has nothing to say; it rejects only on real failure — unparseable
   data, a process error — because rejection means "keep the last good cache".
4. **Never overwrite windows Orca produced.** The merge is fill-only by design;
   do not work around it from the source.
5. **Cross-platform paths via `path.join`**, with the tool's own env overrides
   (`XDG_CACHE_HOME` and friends) honoured. A tool that exists on one OS returns
   null on the others — the same machine can run Linux Orca tomorrow.
6. **Subprocesses through `runProcess`** from `src/shared/child-process/run-process.ts`,
   never `node:child_process` — the import-boundary ratchet test fails the build
   otherwise.
7. **Honour the `AbortSignal`** in the fetch options; abandon work when it
   fires. `homeDir`/`env` overrides exist for tests — use them instead of the
   real home directory in fixtures.

## The aiuse source

The first source, `src/main/rate-limits/external-sources/aiuse/`, is the
reference implementation of every rule above. Its contract (specifics marked
"(verify)" were not yet in the tree when this page was written):

- reads `$XDG_CACHE_HOME/aiuse/snapshots/latest.json`, default
  `~/.cache/aiuse/snapshots/latest.json`;
- accepts only a snapshot with `"complete": true`; figures live in
  `.snapshot.accounts[]`;
- treats the snapshot as fresh for 1500 s — aiuse's own
  `analysis.fresh_threshold_seconds` default (verify);
- when stale, runs `aiuse sample` — aiuse's self-throttling sampler; never
  `aiuse --json`, `--live`, or `--force` (verify) — through `runProcess`, then
  re-reads the snapshot;
- maps aiuse service names to Orca provider ids: `claude`, `codex`, `cursor`,
  `opencode-go`, `gemini`, `antigravity`, `grok`, `kimi`, `minimax`; other
  services are skipped, and aiuse's `disabled_services` is honoured (verify);
- slots windows by shape (verify): `pool_family` `'fable'` → `fableWeekly`;
  300 min → `session`; 10080 min → `weekly`; ≥ 28 days → `monthly`; any other
  window → a bucket named by its label.

## Adding a source: CodexBar worked example

This walkthrough adds [CodexBar](https://codexbar.app) — a macOS menu-bar app
tracking usage, limits, and credits across dozens of AI coding providers
([source](https://github.com/steipete/CodexBar)) — as a second source. CodexBar
ships a Commander CLI that mirrors the menu-bar app's provider fetchers,
`codexbar usage --format json` (verify the exact invocation against
`docs/cli.md` in the CodexBar repository before shipping). Two properties of
the tool shape the source: it is macOS-only, and its CLI performs the fetch
itself rather than reading a cache the app keeps — so the source resolves null
on other platforms (rule 5) and gates the CLI behind its own freshness
interval rather than calling it every cycle (rule 1).

1. **The source module.**
   `src/main/rate-limits/external-sources/codexbar/codexbar-usage-source.ts`,
   exporting `codexbarUsageSource: ExternalUsageSource` — `id: 'codexbar'`,
   `displayName: 'CodexBar'`, `settingsKey: 'codexbarUsageSourceEnabled'`, and
   the `fetch`. Split out two companions while you are there:
   `codexbar-provider-map.ts` (CodexBar provider ids → Orca provider ids;
   unknown ids skipped) and `codexbar-usage-schema.ts` (zod decode of the CLI's
   JSON). Resolve null on non-darwin platforms and when the binary is absent.
2. **The id and settings-key unions.** `ExternalUsageSourceId` in
   `external-usage-source.ts` gains `'codexbar'`; the `settingsKey` union in the
   same file gains `'codexbarUsageSourceEnabled'`. Both are closed unions, so
   the compiler walks you through every switch that must learn the new member.
3. **The settings key.** Add `codexbarUsageSourceEnabled: boolean` to the three
   shared files listed under "The settings gate", doc comment and all.
4. **The registry.** Import the source and append it to
   `EXTERNAL_USAGE_SOURCES` in `external-usage-source-registry.ts`. Position is
   both precedence (earlier wins a shared provider) and Settings display order;
   after aiuse is right unless CodexBar should outrank it.
5. **The Settings row.** Mirror the aiuse row in
   `ExternalUsageSourcesSection.tsx` — a `SearchableSetting` with a `Switch`
   bound to the key — and add its entry to
   `getAccountsExternalUsageSourcesSearchEntries` in `accounts-search.ts`.
6. **Tests.** The source's own `codexbar-usage-source.test.ts` (fixture decode,
   provider mapping, not-installed → null, freshness gating), plus extend the
   two suites that pin the layer's behaviour: `service-external-usage.test.ts`
   (a cycle collects only enabled sources; a rejection keeps the cached
   figures; registry order decides a shared provider) and
   `status-bar-provider-visibility.test.ts` (source-supplied figures count as
   configured). Drive everything through the `homeDir`/`env` fetch options and
   a mocked `runProcess`, with the CLI output captured once as a fixture under
   `external-sources/codexbar/__fixtures__/`.

## Not available to plugins

The plugin system cannot supply usage data. A plugin manifest's `contributes`
(`src/shared/plugins/plugin-manifest.ts`) is a strict schema over panels,
commands, events, languagePacks, keybindings, vmRecipes, and agents only; the
capability set (`src/shared/plugins/plugin-capabilities.ts`) has no usage
surface, and no plugin host method or event touches `RateLimitState`. A plugin
can draw its own panel, but it cannot feed the status bar, the usage roster, or
mobile. An external usage source is an in-main module compiled into Orca — that
is deliberate: it runs in the process that owns the rate-limit state and the
account store, and it needs no capability negotiation to reach them.
