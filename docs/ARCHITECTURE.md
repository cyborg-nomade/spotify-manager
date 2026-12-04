# Architecture

## Purpose and boundaries

Spotify Manager is a single-user application that turns a personal listening
policy into cautious Spotify and Last.fm workflows. It is intentionally a
modular monolith:

- one Python package contains feature interfaces, application workflows and pure domain policies;
- one process serves the web UI and API;
- working JSON and JSON-lines files provide mirrors, checkpoints, and audit logs;
- private Hub datasets durably share routine state and canonical data files;
- Spotify remains authoritative for the live library and playlists;
- Last.fm remains authoritative for scrobbles; and
- there is no database or external task queue.

The named behaviors come from
[`THE RULES OF MUSIC LISTENING.md`](../THE%20RULES%20OF%20MUSIC%20LISTENING.md).
The code adds operational safeguards such as dry runs, idempotency checks,
atomic state writes, resumability, retries, and audit logs.

## System context

```mermaid
flowchart LR
    User["Single operator"]
    CLI["Typer CLI"]
    Web["Web cockpit"]
    API["FastAPI service"]
    Routines["Application workflows"]
    Files["JSON state and mirrors"]
    Spotify["Spotify Web API"]
    LastFM["Last.fm API and export"]
    Random["Random.org"]
    EveryNoise["Every Noise pages"]
    HF["Private Hugging Face Space"]
    HubData["Private state and data datasets"]
    Actions["GitHub Actions nightly trigger"]

    User --> CLI
    User --> Web
    Web --> API
    CLI --> Routines
    API --> Routines
    Routines <--> Files
    Routines <--> Spotify
    Routines <--> LastFM
    Routines --> Random
    Routines --> EveryNoise
    Web --- HF
    Actions --> HF
    Routines <--> HubData
```

## Runtime surfaces

### CLI

`spotify_manager/main.py` defines the Typer application installed as
`spotify-manager`. Its stable command signatures construct feature adapters in
`interfaces/cli/features/`. Those adapters own terminal rendering and prompts,
and invoke shared functions in `interfaces/operations/` or `lookup_operations.py`.
The invocation constructs concrete dependencies and calls application use cases;
pure decisions stay in `domain/`. See the complete
[request and return map](refactor/CALL_PATH_SIMPLIFICATION.md).

CLI commands use Rich for progress, tables, status messages, and cautious
confirmation. Each public Typer command has a same-named recipe in `justfile`.
The recipe forwards arguments without changing them.

```text
just flush-new-wine --dry-run
        |
        v
uv run spotify-manager flush-new-wine --dry-run
        |
        v
main.py → interfaces/cli/features/wine.py
        |
        v
interfaces/operations/new_wine.py
        |
        v
application/new_wine.py → domain policies
        |
        v
summary → CLI rendering
```

### Pure API

`spotify_manager/api.py` creates `spotify_manager.api:app`. It exposes live
lookups, legacy maintenance endpoints, and background-job adapters for the
interactive routines. Pydantic response models make the job protocol explicit.

Each route declaration sits beside its endpoint. Named feature handlers own
validation and response translation; `interfaces/http/jobs.py` owns runtime
resources and job launch construction. Album evaluation calls the named
application function and presenter directly. This keeps editor navigation from
URL to policy visible in source.

The pure API does not add the shared-password middleware or serve the frontend.
It is intended for loopback development, tests, or another trusted wrapper.

### Web deployment wrapper

`spotify_manager/web.py` imports the same FastAPI application and adds:

- `PasswordMiddleware` using the `X-App-Password` request header
- The responsive cockpit at `/`
- Listening Explorer at `/lastfm`
- The standalone Genre Reveal route at `/genre-reveal`
- Server-side Genre Reveal state endpoints

The web entry point is `spotify_manager.web:app`. The Docker container starts it
through `start.sh` on port 7860.

### Frontend

`spotify_manager/frontend/index.html` is a dependency-free single-page control
cockpit. Its modules group related routines and poll the API for progress,
choices, results, and terminal-style logs. It reconnects to active in-process
jobs after a browser reload.

`spotify_manager/frontend/genre-reveal.html` is the preserved Every Noise
nearest-neighbor route with server-backed completion state.

`spotify_manager/frontend/lastfm.html` loads the Listening Explorer shell.
Feature modules own their views and shared modules handle sign-in, publications,
URL selections, and recorded-play details. See the
[frontend refactor record](FRONTEND_REFACTOR.md) for the module map and releases.

## Internal layers

| Layer | Location | Responsibility |
| --- | --- | --- |
| Configuration | `spotify_manager/settings.py` | Parse `.env` and process environment values with Pydantic Settings. |
| Authentication and clients | `spotify_manager/client/`, `spotify_manager/_auth.py` | Spotify OAuth, credential rotation, Last.fm HTTP calls, and web password enforcement. |
| Stable entry points | `spotify_manager/main.py`, `spotify_manager/api.py`, `spotify_manager/web.py` | Preserve command/endpoint signatures, overrides, composition and web delivery. |
| Feature interfaces | `spotify_manager/interfaces/cli/`, `spotify_manager/interfaces/http/` | Validate input, own job signals, present results and translate interface errors. |
| Invocation inputs | `spotify_manager/interfaces/requests/` | Cohesive typed options, named interaction resources and persistence resources with small constructors. |
| Shared invocations | `spotify_manager/interfaces/operations/`, `lookup_operations.py`, `sauvignon_operations.py` | Construct invocation dependencies and invoke named application stages for CLI and HTTP. |
| Application | `spotify_manager/application/` | Sequence observations, decisions, accepted effects, checkpoints and recovery. |
| Domain | `spotify_manager/domain/` | Pure listening, ranking, progression, selection and state rules. |
| Composition | `spotify_manager/bootstrap/` | Construct explicit dependencies without advancing application stages; `clients.py` owns Last.fm client creation. |
| Compatibility and SDK leaves | `spotify_manager/routines/`, `spotify_manager/processors/` | Keep public imports and concrete SDK/file/validation helpers whose contracts remain frozen. Internal code skips their primary workflow forwarding entries. |
| Models | `spotify_manager/models/` | Pydantic models for exports, mirrors, lookups, albums, artists, tracks, and statistics. |
| Persistence helpers | `spotify_manager/loaders_savers/` | Load and save canonical and legacy JSON files. |
| Utilities | `spotify_manager/utils/` | Sorting, comparison, and growth calculations. |
| Central state | `spotify_manager/core/state/`, `spotify_manager/infrastructure/` | State interface, schema, concurrency, local adapter, and private-Hub adapter. |
| Local data | `spotify_manager/files/` | Exports, mirrors, caches, staging, backups, and audit logs. |

Feature interfaces supply invocation-owned choice, progress, retry and cancellation
objects with explicit methods to the shared operation. Some compatibility type
names still contain `Callbacks`; their fields are named resources, not functions.
Application workflows retain Spotify mutation
order and persistence/recovery sequencing; domain policies retain eligibility and
selection. Results return to CLI or HTTP presenters. Concrete infrastructure
bindings use explicit imports rather than mutable routine-module function lookup.
Fixed domain rules are direct imports and calls in the application. Concrete
stage objects expose named `run`, `plan` or `resolve` methods; coordinators call
those methods directly instead of receiving bound-method callbacks. Cohesive
external resource objects expose catalog, playlist, history and state methods.
Application stages stay visible in the application path, including child history
refreshes, annual imports, release matching and Wine Cellar refill. Operator,
notification, cancellation, retry and clock resources also use named methods.
The [call-path guide](refactor/CALL_PATH_SIMPLIFICATION.md)
shows the entry, decision and result paths by family.

Ordinary I/O, schema validation and checkpoint ownership use named objects, not
bags of functions. Fixed presenters and operational stages are direct calls.
Four former function-valued Python helper APIs were explicitly retired during
Item 7a; the [final report](refactor/FINAL_VERIFICATION.md#compatibility-edges-and-cleanup)
lists their replacements. Normal routines use named state codecs and catalog/file
resources. A callback dependency guard rejects new execution indirection and
records each unavoidable framework/standard-library call or private SDK method
capture whose lookup timing is frozen. An interaction or retry label is not an
exemption. See the [boundary inventory](refactor/CALL_PATH_SIMPLIFICATION.md#ordinary-io-and-execution-dependencies-2026-10-20).

The [retained helper inventory](refactor/RETAINED_LEGACY_HELPERS.md) records the
remaining compatibility and frozen SDK source boundaries.

## Routine families

| Family | Routines |
| --- | --- |
| Library mirrors and recovery | `analyse_library`, `review_album_limits`, `recover_removed_albums`, `review_artists` |
| Last.fm history and recommendations | `scrobble_history`, `found_art`, `sauvignon`, `the_queue`, `something_old`, `release_check` |
| Recovery tracks | `blast_from_past`, `daily_mind_radio` |
| Discovery tracks | `genre_reveal`, `new_kids`, `new_wine`, `queue_3`, plus Queue 2 behavior in `new_kids` |
| Deep listening | `slow_listening`, `something_old` |
| Album cycles | `sauvignon`, `requeue_for_a_dream`, `palace_of_memory` |
| Discography planning | `discography` |
| Legacy maintenance | `monthly_routine`, `convert_library_file`, `count_items` |
| Deployment data transfer | `upload_library_files` |

The [README command reference](../README.md#library-mirror-commands) documents
the user-visible behavior and safety rules for every command.

## Execution model

### Foreground CLI and runtime ownership

Typer parses the stable synchronous command signature. `run_cli` enters one
top-level async runtime and awaits the named feature method. Application stages
await I/O and operator choices; domain decisions are ordinary pure functions.
Named interaction resources own progress, retry and prompts. Interruptible
routines save their active state at safe boundaries.

`bootstrap.execution.ExecutionRuntime` lazily owns the native HTTP pool,
credential coordination, admitted jobs and bounded blocking work. CLI invocation
and web lifespan each have one owner. Clients are never reused across loops.
Complete Last.fm, Hub, file and retained SDK operations run through bounded
resources; application workflows themselves stay on the async path.

All durable routine state is accessed through `core.state.StateService`.
Routines own validation for their namespace; the service owns document schema,
namespace merge, optimistic concurrency, visibility, manual replacement, and
export. `infrastructure.huggingface.HubStateStore` persists the single document
in a private dataset, while `JsonStateStore` provides isolated local/test use.

### Async web jobs

Long-running web commands are represented by in-memory job objects in
`interfaces/http/job_records.py`, registered through `interfaces/http/jobs.py`,
and scheduled as lifespan-owned async tasks through `JobTasks`. A typical interactive
job follows this state machine:

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running
    running --> waiting: choice or retry wait
    waiting --> running: choice submitted or retry resumes
    running --> completed
    running --> failed
    running --> cancelling: cancel requested
    waiting --> cancelling: cancel requested
    cancelling --> cancelled
    running --> paused: routine saved a resumable boundary
```

The API keeps at most the latest 250 log entries per job in memory. A page
reload can rediscover active jobs through each command's collection endpoint.
A process restart removes the in-memory job object, but routines with durable
state can start again from their last saved boundary.

Only one active job of a given routine is accepted. Attempts to start a second
one return HTTP 409. Choice endpoints notify that job's awaited signal; cancel
endpoints set its cancellation signal, checked at safe boundaries. Shutdown drains
admitted work before closing pooled clients. Accepted writes retain their existing
checkpoint/reconciliation sequence. See [async execution](refactor/ASYNC_EXECUTION.md).

### Mutation ordering and idempotency

Playlist transition routines generally add the replacement track before
removing the previous marker. They re-read playlist membership before a live
write and persist completed items after successful mutations. This makes a
retry safer if the process stops between operations.

Dry run is the default in the web cockpit for routines that can substantially
change playlists or library state. The README calls out the few dry runs that
still persist safe metadata, such as Last.fm refreshes or confirmed artist
mappings.

## External integrations

### Spotify

CLI and HTTP execution use the native adapter in
`infrastructure/spotify_async/`, constructed by `bootstrap/spotify_async.py` and
owned by `ExecutionRuntime`. One HTTPX pool serves the invocation's existing
request profiles; per-credential refresh coordination does not serialize all I/O.
One primary app and up to four optional apps (`app5` through `app8`) retain their
OAuth managers, cache paths, scope and activation order.

The client requests playlist read/write, library read/write, and follow
read/write scopes. On HTTP 429 it refreshes and activates the next configured
credential set, then retries the same request. GET connection resets and
timeouts receive short exponential retries. Selected routines add their own
cancellable retry policy for Spotify 5xx responses.

The library analyzer controls retries itself: its 5xx backoff starts at 10
seconds and is capped at 30 minutes. In the CLI, a waiting analysis can quit
cleanly or force credential rotation.

Standard, analysis and interactive retry profiles retain their original
differences; the transport does not invent a common retry policy. The retained
`client.RotatingSpotify` and synchronous Python facades support caller-owned SDK
clients. Normal CLI/HTTP paths use native async methods directly. See the
[native transport guide](refactor/ASYNC_SPOTIFY_TRANSPORT.md) for HTTP contracts
and [independent-read guide](refactor/INDEPENDENT_READS.md) for the bounded
four-batch catalog overlap. Writes, dependent pages and membership observations
remain sequential. Cache lifetime ends with that metadata operation.

### Last.fm

`spotify_manager/client/lastfm.py` provides read-only API access. The canonical
history file is incrementally refreshed from `user.getRecentTracks`; other
routines use Last.fm similarity and popularity data to reconstruct track,
artist, and album recommendations.

Only an API key and username are required. The Last.fm shared secret is not used
because the application does not perform authenticated Last.fm writes.

### Random.org

Blast from the Past, Daily Mind Radio, Palace of Memory, and the empty-Memory-Lane discography fallback use Random.org
responses as required by the listening rules. They intentionally do not fall
back to a local pseudorandom generator when Random.org is unavailable.

### Every Noise

Genre Reveal parses the preserved Every Noise route and the selected genre page
to find its main Spotify playlist. It saves that playlist and samples tracks
into the configured destination.

### Hugging Face Hub and Spaces

The `huggingface_hub` client uploads refreshed source exports. The production
web app runs in a private Docker Space. Durable routine state and canonical
Spotify/Last.fm data use separate private datasets. The Space container holds
hydrated working copies plus replaceable caches, logs, backups, and staging.
Deployments use explicit file lists and never overwrite either dataset.

## Data flow and authority

```mermaid
flowchart TD
    SpotifyLive["Live Spotify library and playlists"]
    SpotifyExport["YourLibrary.json export"]
    LastFMApi["Last.fm API"]
    LastFMExport["Canonical scrobble export"]
    Mirrors["Canonical Spotify mirrors"]
    Routines["Routine planning and decisions"]
    SharedState["Private Hub state.json"]
    SharedData["Private Hub canonical-data manifest and blobs"]
    Runtime["Local cache, log, staging, and backup files"]

    SpotifyLive -->|live analysis| Mirrors
    SpotifyExport -->|async analysis only| Offline["Suffixed async outputs"]
    LastFMApi -->|incremental refresh| LastFMExport
    Mirrors <--> SharedData
    LastFMExport <--> SharedData
    Mirrors --> Routines
    LastFMExport --> Routines
    SpotifyLive <--> Routines
    Routines <--> SharedState
    Routines <--> Runtime
```

When a focused live lookup is possible, routines prefer Spotify. Canonical
mirrors are used where a complete inventory is required or to reduce API cost.
`YourLibrary.json` is an explicit offline source, not an implicit live fallback.
See [Data and state](DATA_AND_STATE.md) for exact ownership and persistence
rules.

## Repository structure

```text
spotify-manager/
|-- .env.example                 Sanitized local configuration template
|-- Dockerfile                   Hugging Face Docker image
|-- start.sh                     Token-cache seeding and production startup
|-- justfile                     Development and CLI recipe facade
|-- pyproject.toml               Package, dependencies, tools, entry points
|-- uv.lock                      Locked Python dependency graph
|-- README.md                    Quick start and command reference
|-- DEPLOY.md                    Hugging Face operations runbook
|-- docs/                        Architecture and operator guides
|-- spotify_manager/
|   |-- _auth.py                 Shared-password middleware
|   |-- api.py                   FastAPI route declarations and endpoints
|   |-- main.py                  Typer CLI and Rich prompt adapters
|   |-- settings.py              Pydantic environment settings
|   |-- web.py                   Gated frontend deployment wrapper
|   |-- client/                  Spotify and Last.fm clients
|   |-- core/state/              Central state service and contracts
|   |-- frontend/                Cockpit and Genre Reveal HTML applications
|   |-- infrastructure/          Hugging Face and local persistence adapters
|   |-- interfaces/              Feature adapters, typed invocation inputs and presenters
|   |-- application/             Named business workflows and integration ports
|   |-- bootstrap/               Concrete dependency and client construction
|   |-- domain/                  Pure listening policies
|   |-- loaders_savers/          Canonical JSON persistence helpers
|   |-- models/                  Pydantic data models
|   |-- processors/              Shared transformations and lookups
|   |-- routines/                Compatibility entries and preserved SDK/file leaves
|   |-- utils/                   Sorting and calculations
|   `-- files/                   Exports, mirrors, caches, logs, and staging
`-- tests/                       Unit, CLI, API, web, and routine tests
```

## Security model

- The project is single-user and is not designed for untrusted multi-tenant
  execution.
- The deployed repository must be private because it contains personal library
  and listening-history exports.
- `APP_PASSWORD` protects API requests made through `web.py`, but it is only a
  shared secret, not an identity system.
- `spotify_manager.api:app` has no password middleware. Bind it to loopback or
  place it behind a trusted authentication layer.
- OAuth cache JSON contains refresh tokens with write scopes. It is excluded
  from Git and Docker and supplied to the Space as secrets.
- `.env` and token cache files must never be committed.

## Development workflow

Install the locked environment, then use the existing quality gates:

```console
just install
just format
just ci-test
just lint-audit
```

`just ci-test` runs Ruff, package/automation typing, strict business/native typing
and the randomized suite with branch instrumentation. Statement/branch floors
are checked separately: 95%/90% package-wide and 98%/95% for each business layer.
`just test` runs lint and the same full-suite coverage gates; `just test-architecture`
checks dependency direction, cycles, direct calls and the quality guards.
See the [enforcement guide](refactor/TYPING_AND_ARCHITECTURE.md) for the exact
boundaries and CI checks. Tests mirror the package layers, with additional CLI,
API job, authentication and web integration coverage at `tests/` root.

### Adding or changing a routine

Follow [Adding or changing a routine](ADDING_A_ROUTINE.md) for concrete route,
application, domain and presenter navigation, dependency rules and the test
recipe. Behavioral changes require a separate contract review; this refactor's
frozen fixtures remain immutable.

## Known architectural constraints

- `api.py` lists the 115 stable application routes with their endpoint signatures.
  Runtime administration lives in `interfaces/http/jobs.py`; feature workers own
  execution. Keep future shared job behavior cohesive and directly named.
- Background jobs and their displayed logs are process-local. Durable routine
  state handles restarts, but there is no distributed worker or job database.
- Runtime persistence is file-based. Concurrent writes outside the application
  locks are unsupported.
- Some legacy maintenance workflows still use `albums_total.json`, control
  files, and `YourLibrary.json`. New focused workflows should use live Spotify
  state unless they require a complete inventory.
