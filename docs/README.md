# Project Documentation

Spotify Manager is a personal automation application for maintaining a Spotify
library and carrying out the listening routines defined in
[`THE RULES OF MUSIC LISTENING.md`](../THE%20RULES%20OF%20MUSIC%20LISTENING.md).
The same Python routine layer is exposed through a Typer CLI, a FastAPI service,
and a responsive web cockpit.

The [Listening Explorer](listening-explorer/README.md) is the companion Last.fm
page at `/lastfm`, linked from the Data Signal Board. It adds activity, taste
evolution, discovery, and forgotten-favorite views over verified published
history. Its [approved plan](listening-explorer/IMPLEMENTATION_PLAN.md) and
[release record](listening-explorer/RELEASE_VERIFICATION.md) describe the scope
and verification. The deployed [Time Capsule release](listening-explorer/TIME_CAPSULE_RELEASE.md)
adds Musical Eras and On This Day. The deployed [Library Bridge release](listening-explorer/LIBRARY_BRIDGE_RELEASE.md) compares selected history with published Spotify collections using explicit name evidence.

## Reading paths

### Running the project

1. Read [Configuration](CONFIGURATION.md).
2. Follow the [README command reference](../README.md#library-mirror-commands).
3. For the browser interface, read [Web application and API](WEB_APP.md).

### Understanding or changing the project

1. Start with the concise [Architecture Specification](ARCHITECTURE_SPEC.md).
2. Read the detailed [Architecture](ARCHITECTURE.md) when changing internals.
3. Read [Data and state](DATA_AND_STATE.md) before touching anything under
   `spotify_manager/files/`.
4. Follow the [routine developer guide](ADDING_A_ROUTINE.md) from a route or
   command to its named use case and domain rule. Use the routine-specific
   [README](../README.md) section for the operator contract; `routines/` retains
   external Python compatibility entries.
5. Run the quality checks documented in
   [Architecture: development workflow](ARCHITECTURE.md#development-workflow).

For the approved Clean Architecture refactor, follow the
[refactor roadmap](REFACTOR_ROADMAP.md), including its compatibility gates and
per-item branch, review, deployment, and merge workflow.
The [item 1 compatibility inventory](refactor/README.md) freezes the existing
interfaces and maps listening rules to current implementation and test evidence.
The [item 3 policy guide](refactor/DOMAIN_POLICIES.md) describes the extracted
domain rules, independent tests, and local web review workflow.
The [item 4 integration guide](refactor/INTEGRATION_PORTS.md) explains the typed
ports, explicit construction, compatibility bridges, and their verification.
The [item 5 vertical-slice guide](refactor/VERTICAL_SLICES.md) follows album
evaluation and Requeue from CLI/HTTP entry points through application use cases,
pure policies, and integration adapters.
The [item 7a simplification plan](refactor/CALL_PATH_SIMPLIFICATION.md) and
[ADR 003](adr/003-direct-use-case-paths.md) define the owner-approved call-path
cleanup before async work. The [Dead Air frontend refactor](FRONTEND_REFACTOR.md)
records the subsequent cockpit and Listening Explorer releases.
The [Item 9 async execution guide](refactor/ASYNC_EXECUTION.md) follows native
request paths, resource ownership and retained synchronous Python APIs.
The [Item 10 read-efficiency guide](refactor/INDEPENDENT_READS.md) records measured
request budgets, bounded catalog overlap and the preserved sequential boundaries.
The [Item 11 enforcement guide](refactor/TYPING_AND_ARCHITECTURE.md) describes
default strict business typing, architecture guards and independent CI coverage
floors.
All roadmap items are implemented, owner-approved and deployed. The
[Item 12 final verification report](refactor/FINAL_VERIFICATION.md) closes the
backend plan with the release record, evidence and remaining limitations.

The [approved improvements roadmap](IMPROVEMENTS_ROADMAP.md) follows the completed
refactor with separately reviewed routine changes. It retains the architecture,
engineering rules, and per-item release workflow. All 12 improvement items
are now owner-approved, deployed and verified; the
[improvements conclusion](improvements/FINAL_VERIFICATION.md) records the delivered
behavior, final release and operational handoff.

### Operating the Hugging Face Space

1. Read [Data and state](DATA_AND_STATE.md), especially the state ownership
   rules.
2. Follow [DEPLOY.md](../DEPLOY.md) for initial setup or a state-preserving
   release.
3. Use the Space logs and health endpoint for post-deployment verification.

## Documentation map

| Document | Primary audience | Purpose |
| --- | --- | --- |
| [`README.md`](../README.md) | Users and operators | Quick start and detailed CLI routine reference. |
| [`ARCHITECTURE_SPEC.md`](ARCHITECTURE_SPEC.md) | Maintainers and reviewers | Concise current-state specification: modules, APIs, schemas, progress, and backlog. |
| [`REFACTOR_ROADMAP.md`](REFACTOR_ROADMAP.md) | Maintainers and reviewers | Approved refactor sequence, behavior-preservation tests, and delivery workflow. |
| [`FRONTEND_REFACTOR.md`](FRONTEND_REFACTOR.md) | Users, reviewers, and maintainers | Dead Air cockpit and Explorer release history, module ownership, and verification. |
| [`IMPROVEMENTS_ROADMAP.md`](IMPROVEMENTS_ROADMAP.md) | Maintainers and reviewers | Completed 12-item routine improvements roadmap and per-item release guides. |
| [`IMPROVEMENTS_ROADMAP_2.md`](IMPROVEMENTS_ROADMAP_2.md) | Maintainers and reviewers | Approved second-round improvements and per-item acceptance criteria. |
| [`improvements/FINAL_VERIFICATION.md`](improvements/FINAL_VERIFICATION.md) | Operators and maintainers | Improvements conclusion, final release evidence, and operational handoff. |
| [`refactor/CHARACTERIZATION.md`](refactor/CHARACTERIZATION.md) | Maintainers and reviewers | Offline effect traces, fault injection, test isolation, and migration regression checks. |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | Maintainers | System context, layers, execution paths, integrations, and extension points. |
| [`CONFIGURATION.md`](CONFIGURATION.md) | Users and operators | Dependencies, credentials, settings, local authentication, and startup commands. |
| [`DATA_AND_STATE.md`](DATA_AND_STATE.md) | Operators and maintainers | File taxonomy, source-of-truth hierarchy, persistence, backups, and recovery. |
| [`WEB_APP.md`](WEB_APP.md) | Web users and API clients | Web authentication, background-job protocol, endpoint groups, and local use. |
| [`DEPLOY.md`](../DEPLOY.md) | Operators | Private Hugging Face Space deployment and rollback runbook. |
| [`THE RULES OF MUSIC LISTENING.md`](../THE%20RULES%20OF%20MUSIC%20LISTENING.md) | Product owner and maintainers | Behavioral rules implemented by the playlist routines. |

## Glossary

| Term | Meaning |
| --- | --- |
| Source export | A file produced outside the app, notably `YourLibrary.json` or the Last.fm scrobble export. |
| Canonical mirror | The app's current local representation of live Spotify albums, tracks, artists, and statistics. |
| Analysis output | An explicitly suffixed `*_async.json` or `*_sync.json` result used for comparison and recovery. |
| Routine state | A restart-safe cursor, mapping, pending choice, or active-run snapshot. |
| Audit log | An append-only `.jsonl` record of decisions and Spotify mutations. |
| Dry run | A preview that avoids playlist or library mutations. A few routines deliberately persist safe metadata such as artist mappings or refreshed scrobbles; their README sections call this out. |
| Interactive job | A web background job that may pause for a choice and resume through a choice endpoint. |
| Central state | The versioned `state.json` in the private Hub dataset, shared by CLI, local web, and deployed web. |
| Container data | Replaceable mirrors, caches, logs, backups, and staging currently held by the deployed Space. |
