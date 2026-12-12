---
title: Spotify Manager
emoji: 🎧
colorFrom: green
colorTo: gray
sdk: docker
app_port: 7860
pinned: false
short_description: Personal Spotify library manager web UI
---

# Spotify Manager

A personal music-library automation system with three interfaces over the same
business use cases:

- a Typer CLI for local, interactive work;
- a FastAPI service for programmatic access and background jobs; and
- a responsive, password-gated control cockpit deployed as a private Hugging
  Face Docker Space.

The project combines live Spotify state, exported Spotify library data, Last.fm
scrobbles, Random.org selections, and a set of listening rules into cautious,
resumable playlist and library-maintenance workflows. Destructive routines
prefer dry runs, checkpoint their progress, and keep JSON-lines audit logs.

## Documentation

| Guide | Contents |
| --- | --- |
| [Documentation index](docs/README.md) | Reading paths and project glossary. |
| [Architecture specification](docs/ARCHITECTURE_SPEC.md) | Concise current modules, APIs, schemas, delivery status, and backlog. |
| [Approved refactor roadmap](docs/REFACTOR_ROADMAP.md) | Behavior-preserving Clean Architecture migration, test gates, and delivery workflow. |
| [Completed improvements roadmap](docs/IMPROVEMENTS_ROADMAP.md) | All 12 released routine improvements, acceptance criteria, and release workflow. |
| [Completed second improvements roadmap](docs/IMPROVEMENTS_ROADMAP_2.md) | All five follow-up improvements, including nightly Flush Mode checks; [conclusion](docs/improvements-2/FINAL_VERIFICATION.md). |
| [Improvements conclusion](docs/improvements/FINAL_VERIFICATION.md) | Delivered behavior, final verification, release evidence, and operational handoff. |
| [Follow a request through the layers](docs/refactor/CALL_PATH_SIMPLIFICATION.md) | Feature entry points, named use cases, domain policies and result presenters for every family. |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, integrations, failure handling, and repository structure. |
| [Configuration](docs/CONFIGURATION.md) | Requirements, installation, Spotify OAuth, every environment variable, and local execution. |
| [Data and state](docs/DATA_AND_STATE.md) | Source exports, live mirrors, checkpoints, caches, logs, backups, and ownership rules. |
| [Web application and API](docs/WEB_APP.md) | Local servers, authentication, endpoint families, background jobs, and UI behavior. |
| [Listening Explorer](docs/listening-explorer/README.md) | Companion Last.fm dashboard, analytical definitions, snapshots, exports, and verification. |
| [Hugging Face deployment](DEPLOY.md) | Private Space setup, secrets, token seeding, state-preserving releases, verification, and rollback. |
| [Listening rules](THE%20RULES%20OF%20MUSIC%20LISTENING.md) | Behavioral source of truth for the named listening routines. |

The rest of this README is the command reference. `just --list` and
`uv run spotify-manager COMMAND --help` remain the authoritative sources for
the currently installed command-line options.

## Local setup

Install Python 3.14, [uv](https://docs.astral.sh/uv/), and optionally
[just](https://just.systems/), then create `.env` from `.env.example`, fill in
the required values, and sync the locked environment:

```console
cp .env.example .env
just install
```

Without `just`, use `uv sync` directly. See
[Configuration](docs/CONFIGURATION.md) for Spotify application setup, OAuth
scopes, playlist settings, Last.fm credentials, and the exact commands for
running the CLI, API, and web cockpit locally.

The CLI reads Spotify credentials and application settings from `.env`. See
the secrets table below for the required names. The three queue playlist
settings are additionally required by `review-artists`.

Optional Spotify applications are configured as `APP5_CLIENT_ID` plus
`APP5_CLIENT_SECRET`, through the matching `APP8_*` names. Requests start with
the primary `SPOTIPY_*` app and rotate through `app5`, `app6`, `app7`, and
`app8` whenever Spotify returns HTTP 429. The selected app's access token is
force-refreshed before the failed request is retried.

Run `just` or `just --list` to see every recipe. Each Typer command has a
same-named recipe, and arguments are forwarded unchanged:

```console
uv run spotify-manager COMMAND [ARGS]
just COMMAND [ARGS]
```

For example, these two calls are equivalent, including quoted values:

```console
uv run spotify-manager album-decision "Kind of Blue" --artist "Miles Davis"
just album-decision "Kind of Blue" --artist "Miles Davis"
```

Use `--help` through either interface to see the authoritative options for a
command, for example `just review-artists --help`.

## Shared state commands

Routine progress, cursors, mappings, and pending actions live in one versioned
`state.json` in the private Hugging Face dataset
`cyborg-nomade/spotify-manager-state`. Local CLI, local web, and the deployed
Space use the same state service.

```console
just state-show
just state-show --namespace new_wine
just state-export spotify-manager-state.json
just state-edit spotify-manager-state.json
```

The edit command validates the complete document, refuses stale snapshots by
default, asks for confirmation, and writes with an optimistic revision guard.
Use `--force` only for an intentional rollback. The web Data Signal Board has
matching View, Save, Reload, and Export controls. Its guided editor uses
dropdowns, checkboxes, numeric inputs, read-only generated fields, and lazy
collapsible objects; Advanced JSON remains available for deliberate repairs.

## Shared library-data commands

Last.fm history is stored as a gzip-compressed, checksummed artifact in the private
dataset `cyborg-nomade/spotify-manager-data`. Refreshes publish scrobble history and
its manifest entry in a revision-guarded Hub commit. Spotify syncs and routine
updates write local working copies. The dataset retains earlier Spotify snapshots
for explicit reads and recovery.

```console
just library-data-status
just library-data-pull
just library-data-pull --artifact tracks
just library-data-push --artifact scrobbles --yes
```

`library-data-status` compares local checksums with the durable manifest. Pull
retains a local fallback when an artifact has not been seeded. Push is intended
for initial Last.fm seeding and deliberate recovery. Existing Spotify snapshots
are available to read and hydrate, with their publication dates fixed. Ordinary
app and CLI starts hydrate Last.fm history. Listening Explorer and New Wine's
No Discovery refill read the latest complete local Spotify copies. Either web
flow can start album and liked-track maintenance in the background. Albums are
fully rebuilt when the last full sync is over six hours old. Liked tracks
normally get a short additions check, at most once every 15 minutes while in
use. A full rebuild can fill gaps when the recent pages lack a reliable overlap.
Use a manual Full liked-track sync to remove old unlikes from the downloadable
copy. Followed artists use the retained working copy until an explicit refresh
or a routine updates the follows.

Use **Download Spotify mirrors** in the Cockpit to save the working copies
offline. The ZIP contains followed artists, saved albums, liked tracks, and a
manifest with each file's update time and checksum. For migration, run a Full
sync for all three collections, then save the ZIP outside the Space. Keep the
followed-artists file separately from your Last.fm history.

### Nightly refresh automation

`.github/workflows/nightly-library-refresh.yml` uses free GitHub Actions hosted
runners to wake the private Space and update Last.fm history. Primary Recent
runs are Monday-Saturday at 00:17 Europe/Berlin. Sunday's 00:37 run fully rebuilds
Last.fm history. Early probes help compensate for delayed GitHub scheduling and
exit unless they arrive inside the 22:00-05:00 Berlin maintenance window,
including on daylight-saving transitions. Deadline stops retain accepted
checkpoints.

The workflow requires matching `AUTOMATION_TOKEN` secrets in GitHub Actions and
the Space, plus a GitHub `HF_SPACE_TOKEN` secret that can access the private
Space. Every maintenance run checks Flush Mode before library-file freshness,
including duplicate triggers whose files are already current. Count failures
retain the previous decision and retry within the maintenance deadline; persistent
Force On/Off selections are preserved.

Manual dispatch includes read-only `check_only`, `full_rebuild`, and
`flush_mode_only` (live counts without library jobs). See the
[nightly Flush Mode guide](docs/improvements-2/05_NIGHTLY_FLUSH_MODE.md).

## Library mirror commands

The library mirror is built through two deliberately separate commands.

Manual Spotify mirror refreshes wait for reported rate-limit cooldowns and
retry automatically. Incremental artist refreshes keep the current mirror and
live-verify new `YourLibrary.json` candidates in batches. Full artist rebuilds
first try Spotify's followed-artists cursor and switch to live batch verification
on HTTP 502 or when the page budget is reached.

### `analyse-library-async`

Reads only `spotify_manager/files/YourLibrary.json` and writes
`albums_total_new_async.json`, `liked_tracks_total_async.json`,
`artists_total_async.json`, and `stats_history_async.json`.

```console
uv run spotify-manager analyse-library-async
just analyse-library-async
```

### `analyse-library-sync`

Reads only the live Spotify API and writes the matching `*_sync.json` files.
It checkpoints every page, reconciles additions made while the scan is running,
and retries Spotify 5xx responses with capped exponential backoff.

```console
uv run spotify-manager analyse-library-sync
just analyse-library-sync
```

During a CLI 5xx retry wait, press `r` to refresh and switch to the next Spotify
credential set and retry immediately, or `q` to stop cleanly. Rerunning the
command resumes from its checkpoint. Both analysis modes keep JSON-lines audit
logs and an undo manifest under `spotify_manager/files/`.

The web app's **Data signal board** refreshes `albums_total_new.json`,
`liked_tracks_total.json`, and `artists_total.json` independently. Albums and
tracks default to **Recent**, which merges unseen entries while intentionally
retaining older entries. Artist refreshes must still traverse Spotify's
cursor-based collection once because it exposes no reliable recent edge, but
Recent avoids the additional reconciliation passes. Use **Full** occasionally to
remove albums, tracks, or artists that have since been unsaved, unliked, or
unfollowed. Every file has its own checkpoint, progress log, backup, and cancel
control.

The **Flush Mode** panel below the board checks The Queue and Queue 2. Automatic
mode activates at 2,400 or 1,200 tracks respectively and exits only when both are
at or below 1,200 and 900. Force On/Off persists independently of count checks.
Active mode blocks new Found Art, Genre Reveal, Queue/Queue 2/Queue 3 and
Sauvignon runs, including dry runs and queue flushes. Existing jobs finish
normally. New Wine begins with No Discovery and allows normal Wine Cellar
discovery only for capacity recovery could not fill. See the
[Flush Mode guide](docs/improvements-2/04_FLUSH_MODE.md).

```console
uv run spotify-manager flush-mode
uv run spotify-manager flush-mode --check
uv run spotify-manager flush-mode --control on
uv run spotify-manager flush-mode --control automatic
```

### `restore-library-sync`

Restore the generated files from a completed analysis by passing the run id
printed in its summary. Omit `--yes` to confirm interactively:

```console
uv run spotify-manager restore-library-sync RUN_ID --yes
just restore-library-sync RUN_ID --yes
```

The same commands are available in the web UI. Their API endpoints return a
background job that can be polled or cancelled. The UI streams timestamped
progress, credential-rotation, retry, and error messages, and keeps the clean
cancel action available while a retry is waiting:

```text
POST /commands/analyse-library-async
POST /commands/analyse-library-sync
POST /commands/refresh-library-mirrors/{albums|tracks|artists}
GET  /commands/library-analysis-jobs
GET  /commands/library-analysis-jobs/{job_id}
POST /commands/library-analysis-jobs/{job_id}/cancel
```

After a web-page reload, the UI reconnects to active jobs through the collection
endpoint, restores their progress and logs, and resumes polling automatically.

## Genre Reveal

The web UI includes a **Genre reveal** launcher immediately below Daily Mind
Radio. It opens the existing 6,132-genre nearest-neighbour route through the
Every Noise map without changing its ordering or controls.

Set `GENRE_REVEAL_PLAYLIST` to the Spotify URL, URI, or ID of the destination
playlist. **Run next genre** opens the first incomplete genre and its main
Every Noise Spotify playlist, saves that playlist to the library, and appends
the first ten tracks that are not already in the configured destination. The
genre is checked only after both Spotify updates and the audit log succeed.

The same operation is available from the CLI. It opens both source pages by
default; pass `--no-open-pages` for a terminal-only run.

```console
uv run spotify-manager genre-reveal
just genre-reveal
just genre-reveal --no-open-pages
```

Completed genres and the **Hide completed** setting are synchronized through
the password-protected `/genre-reveal/state` API and cached in the browser as a
fallback. The browser retains the latest 50 snapshots. Authoritative progress
lives in the `genre_reveal` namespace of the shared Hub-backed `state.json`, so
it is visible to local and deployed clients and survives Space replacement.
Hugging Face dataset revisions provide the server-side backup history.

Successful Spotify operations are appended to
`spotify_manager/files/genre_reveal_log.jsonl`, including the source playlist
and exact track URIs added or skipped. Set `GENRE_REVEAL_LOG_PATH` to move this
audit log to persistent storage.

## Library maintenance commands

### `monthly-routines`

Runs the complete monthly workflow: compare the exported and tracked album
lists, reconcile `albums_total.json` against Spotify, process the previous
control-file results, update statistics, and create the next monthly playlist.

```console
uv run spotify-manager monthly-routines
just monthly-routines
```

### `update-total-albums`

Rebuilds `albums_total.json` from live saved albums. Use `--just-update` to
continue after the number of albums already stored instead of starting at
offset zero.

```console
uv run spotify-manager update-total-albums --just-update
just update-total-albums --just-update
```

### `compare-lib-files`

Compares album ids in `YourLibrary.json` and `albums_total.json`, then writes
the additions and removals to `comparison.json`. This command only reads local
files.

```console
uv run spotify-manager compare-lib-files
just compare-lib-files
```

### `analyse-comp`

Reads `comparison.json`, checks each proposed change against the live Spotify
library, and prints whether the album is currently saved. It does not modify
the live library.

```console
uv run spotify-manager analyse-comp
just analyse-comp
```

### `convert-lib`

Reconciles `albums_total.json` using `comparison.json`, confirming each change
against the live Spotify library before adding or removing the local entry.

```console
uv run spotify-manager convert-lib
just convert-lib
```

### `restore-your-library`

Restores artists and liked tracks found in `YourLibrary.json` but missing from
the live Spotify library. This mutates the Spotify account.

```console
uv run spotify-manager restore-your-library
just restore-your-library
```

### `count-artists`

Prints the number of artists in `YourLibrary.json`; no Spotify request is made.

```console
uv run spotify-manager count-artists
just count-artists
```

### `upload-library-files-to-hf`

Uploads refreshed source exports to the private
`cyborg-nomade/spotify-manager` Hugging Face Space. Authenticate once with
`hf auth login` before running it. By default, the command validates and
uploads both `YourLibrary.json` and `lastfmstats-man-et-arms.json`:

```console
uv run spotify-manager upload-library-files-to-hf
just upload-library-files-to-hf
```

Their update schedules differ, so either export can be uploaded independently:

```console
just upload-library-files-to-hf --your-library-only
just upload-library-files-to-hf --lastfm-only
```

Use `--dry-run` with any mode to validate the JSON and preview the files and
sizes without changing local files or HF. A Last.fm upload also regenerates the
tracked compressed base64 fallback parts, uploads them inline, and removes
obsolete parts from the Space. This keeps the Docker deployment usable when HF
stores the full export through large-file storage. A successful upload to
`main` triggers a Space rebuild.

### `update-scrobble-history`

Keeps `spotify_manager/files/lastfmstats-man-et-arms.json` as the canonical
Last.fm record shared by Blast from the Past, Daily Mind Radio, Found Art,
Sauvignon recommendations, and Something Old. It reads the latest timestamp in
the export, fetches the complete newer range through `user.getRecentTracks`,
de-duplicates the inclusive boundary, and absorbs the older append-only Found
Art delta when present.

A real update creates a timestamped gzip backup under
`spotify_manager/files/lastfm_history_backups/`, completes the replacement
through an adjacent temporary file, and records the counts in
`scrobble_history_update_log.jsonl`. If fetching, backup creation, or the
temporary write fails, the existing export remains in place.

```console
uv run spotify-manager update-scrobble-history --dry-run
just update-scrobble-history --dry-run

uv run spotify-manager update-scrobble-history
just update-scrobble-history
```

Dry-run mode fetches and merges the live delta only in memory. It does not
rewrite the export, create a backup or audit record, or change Spotify.

The Data Signal Board runs the updater as a reconnectable background job.
Recent is selected by default and merges newer scrobbles; Full rebuilds history
from the API. Sync applies the selected mode without a dry-run checkbox.
The card shows counts and logs, restores the running mode after reload, and
offers cancellation while active. Replacements display their server-side backup
path. CLI and API dry-run options remain available.

**Download** beside Sync saves the latest complete stored history as
`lastfmstats-man-et-arms.json`, preserving the original JSON bytes. It remains
available during a sync and returns the previous publication until the new one
is complete. Download does not start a sync or change the history. If no stored
history exists yet, sync it first.

```text
POST /commands/update-scrobble-history?dry_run=true
GET  /commands/update-scrobble-history-jobs
GET  /commands/update-scrobble-history-jobs/{job_id}
GET  /scrobble-history/download
```

### `blast-from-the-past`

Selects unique dates with scrobbles from
`spotify_manager/files/lastfmstats-man-et-arms.json`, between `2007-11-27` and
December 31 five years before the current year. Random.org chooses indexes into
the available-date list, and its UTC response timestamp determines the Last.fm
page, direction, and position according to section 6 of the music-listening
rules. Each selection is searched on Spotify and added to the playlist configured
by `BLAST_FROM_THE_PAST_PLAYLIST`.

Spotify candidates require an exact normalized artist match and at least 90%
track name similarity. When Last.fm supplies an album, unliked candidates also
require at least 90% album name similarity; liked tracks may override an album
mismatch. Recognized suffixes such as remaster, live, deluxe, and acoustic do
not reduce the score. If several results qualify, a currently liked track is
preferred. Existing playlist tracks and duplicate selections are not added.

```console
uv run spotify-manager blast-from-the-past
just blast-from-the-past

uv run spotify-manager blast-from-the-past --count 3
just blast-from-the-past --count 3

uv run spotify-manager blast-from-the-past --max-playlist-length 50
just blast-from-the-past --max-playlist-length 50

uv run spotify-manager blast-from-the-past --dry-run
just blast-from-the-past --dry-run
```

The default is `--count 10`. Use either `--count` or
`--max-playlist-length`, never both. Count mode processes that many random
dates; unavailable or non-matching tracks can therefore result in fewer Spotify
additions. Maximum-length mode processes the number of open slots found when the
command starts and never intentionally exceeds the requested cap.

The export timestamps are grouped into `Europe/Berlin` calendar dates, matching
the Last.fm date view, without omitting any scrobbles. Random.org must be
reachable; the command does not fall back to local pseudorandom selection.
The loader uses the adjacent compressed parts when the large JSON export is not
materialized correctly by a deployment platform's large-file storage.

The web UI exposes the same count and playlist-cap modes at the top of the page,
plus a checked-by-default dry-run switch. It runs the routine as a background
job, streams its logs and match results, and reconnects to an active run after a
page reload. The API's `dry_run` query parameter also defaults to `true`:

```text
POST /commands/blast-from-the-past
GET  /commands/blast-from-the-past-jobs
GET  /commands/blast-from-the-past-jobs/{job_id}
```

### `blast-from-the-past-artists`

Recovers artists heard during the previous four calendar years but not during
the current one. The routine sorts those Last.fm artists alphabetically,
ignores artists already represented in *A Blast from the Past*, and appends the
most popular live-liked Spotify track for each artist. It checks Spotify Top
Tracks first and falls back to the primary-artist catalog when necessary.

The default is five artists. Candidates without one unambiguous Spotify artist
match or without a liked primary-credit track are skipped, and the routine
continues down the alphabetical list until five tracks have been found or the
candidate list is exhausted.

```console
uv run spotify-manager blast-from-the-past-artists
just blast-from-the-past-artists

uv run spotify-manager blast-from-the-past-artists --count 3
just blast-from-the-past-artists --count 3

uv run spotify-manager blast-from-the-past-artists --dry-run
just blast-from-the-past-artists --dry-run
```

The separate **Artists** row in the Blast from the Past web card starts the same
cancellable background routine and has its own checked-by-default dry-run
switch. The API's `dry_run` query parameter defaults to `true`:

```text
POST /commands/blast-from-the-past-artists
GET  /commands/blast-from-the-past-artists-jobs
GET  /commands/blast-from-the-past-artists-jobs/{job_id}
POST /commands/blast-from-the-past-artists-jobs/{job_id}/cancel
```

### `found-art`

Builds a Last.fm-style recommendation list from the documented API and adds
unheard tracks to the playlist configured by `FOUND_ART_PLAYLIST`. Configure
`LASTFM_API_KEY` and `LASTFM_USERNAME`; the read-only API calls do not require a
Last.fm shared secret or user session.

The routine chooses a diverse mix of 90-day, one-year, and all-time seed tracks
from the Last.fm export, then combines the ranked results from
`track.getSimilar`. Both seed choice and final candidate choice use deterministic
weighted sampling keyed to the Friday that begins the listening week. Repeated
runs during one Friday-Thursday week therefore produce the same proposal, while
the next Friday rotates both the seeds and the candidate order.

A candidate is excluded when the normalized artist and track pair appears in
the canonical export, its freshly fetched in-memory API delta, or a previous
successful Found Art run.
Remaster, deluxe, live, and similar edition suffixes are treated as the same
track. A completed batch contains at most one track per artist; a failed,
already-present, or liked candidate does not prevent another track by that
artist from being considered.

Before changing Spotify, candidates must pass the existing exact-artist and 90%
track-name matching rules. Liked Songs, existing playlist entries, and duplicate
Spotify results are not added. The default Friday-routine batch is 20 tracks:

```console
uv run spotify-manager found-art --dry-run
just found-art --dry-run

uv run spotify-manager found-art
just found-art

uv run spotify-manager found-art --count 10
just found-art --count 10

uv run spotify-manager found-art --max-playlist-length 50
just found-art --max-playlist-length 50
```

Use either `--count` or `--max-playlist-length`, never both. `--seed-count`
defaults to 30. Similar-track responses are cached for resumability during the
current listening week, saved after each seed, and refreshed after the Friday
boundary. Real runs merge newer scrobbles into the canonical export through the
same backup-first history updater; dry runs use the fresh data only in memory.
Every completed real or dry run is recorded in
`spotify_manager/files/found_art_log.jsonl`, including the week, seed sampling
keys, original candidate ranks, and weekly sampling keys.

The web UI places Found Art between Daily Mind Radio and Genre Reveal. Its count
control also defaults to 20, and the background job retains progress logs and
results so the page can reconnect after a reload:

```text
POST /commands/found-art?count=20
GET  /commands/found-art-jobs
GET  /commands/found-art-jobs/{job_id}
```

### `fill-sauvignon-from-lastfm`

Rebuilds Last.fm-style album recommendations for *Sauvignon Terre-Neuve*.
Last.fm does not expose an album-neighbour endpoint, so the routine reuses Found
Art's weekly mix of recent, annual, and all-time track seeds and its cached
`track.getSimilar` responses. Qualifying Spotify track matches are grouped by
their primary artist's album, and evidence from multiple recommended tracks is
combined into an album-level score with a new Friday-based rotation.

Only plain studio albums and EPs are eligible. Singles, compilations, live
releases, deluxe editions, and reissues are excluded. An album is also excluded
when its normalized artist and release identity appears anywhere in the updated
Last.fm history, the current Sauvignon playlist, or a previous successful run.
Saved albums remain eligible when they have no scrobbles. Each run selects at
most one album per artist.

Spotify matches require the recommended artist to be the primary artist of both
the matching track and its album. Equivalent regional copies are resolved
automatically; materially different editions prompt for a choice, skip, or
clean quit. The selected album is represented in Sauvignon by its first playable
track in Spotify's stored track order. The album itself is not saved.

By default the command fills only the available slots up to Sauvignon's 20-item
cap. Use either `--count` or `--max-playlist-length`, never both:

```console
uv run spotify-manager fill-sauvignon-from-lastfm --dry-run
just fill-sauvignon-from-lastfm --dry-run

just fill-sauvignon-from-lastfm --count 5
just fill-sauvignon-from-lastfm --max-playlist-length 10
```

Last.fm responses are cached after every completed seed, so interruptions do
not repeat those calls. Every dry or real run is recorded in
`spotify_manager/files/sauvignon_recommendation_log.jsonl`; only albums actually
added by real runs are excluded permanently.

The Album Cycles module exposes the same routine above Requeue for a Dream. It
defaults to a dry run and the 20-item cap, streams the recommendation trace,
pauses only for materially different Spotify editions, and reconnects to an
active run or pending edition choice after a page reload:

```text
POST /commands/fill-sauvignon-from-lastfm?dry_run=true
GET  /commands/fill-sauvignon-from-lastfm-jobs
GET  /commands/fill-sauvignon-from-lastfm-jobs/{job_id}
POST /commands/fill-sauvignon-from-lastfm-jobs/{job_id}/choice
POST /commands/fill-sauvignon-from-lastfm-jobs/{job_id}/cancel
```

### `something-old`

Implements the Something Old half of *Something Old, Something New*. Configure
`SOMETHING_OLD_NEW_PLAYLIST` with its Spotify URL, URI, or id. The command acts
only when that playlist is empty; otherwise it exits without refreshing history
or prompting.

For an empty playlist, the command refreshes the canonical Last.fm record and
reproduces the Golden Oldies ranking: artists with at least 50 scrobbles are
sorted by ascending average scrobble timestamp. The freshly calculated first
artist is always selected, including when that is the same artist as the
previous run.

The interactive prompt offers three choices:

- Up to ten most-scrobbled Last.fm track titles, resolved with the existing
  exact-artist and 90% track-name Spotify matcher.
- Up to ten tracks from Spotify's current popular-track ranking for the artist.
- One complete studio album or EP. Releases use the same filtering and edition
  rules as Slow Listening: singles, compilations, live releases, soundtracks,
  and similar non-studio releases are excluded; duplicate editions prefer saved
  or plain versions; choices are displayed chronologically.

The playlist is checked again immediately before the selected tracks are
added. Successful real additions are recorded with their exact Spotify URIs in
`spotify_manager/files/something_old_log.jsonl`.

```console
uv run spotify-manager something-old --dry-run
just something-old --dry-run

uv run spotify-manager something-old
just something-old
```

Dry runs still fetch the latest Last.fm data and show all prompts and Rich
tables, but neither local files nor Spotify are changed.

The web card uses the same cautious dry-run default and exposes each artist,
source, and album/EP choice through a reconnectable background job. Reloading
the page restores the active prompt and its logs.

```text
POST /commands/something-old?dry_run=true
GET  /commands/something-old-jobs
GET  /commands/something-old-jobs/{job_id}
POST /commands/something-old-jobs/{job_id}/choice
POST /commands/something-old-jobs/{job_id}/cancel
```

### `check-new-releases`

Checks Spotify for releases by every Last.fm artist with at least 100 all-time
scrobbles. Before a new run, it updates the shared canonical Last.fm history and
ranks all artists by scrobble count. Configure `WINE_CELLAR_PLAYLIST` and
`NEW_VINTAGE_PLAYLIST` with Spotify playlist URLs, URIs, or ids.

Every check scans from January 1 of the current year through today and uses
persisted Spotify release ids to avoid repeated decisions. The routine reads
every Spotify catalog page because the API does not guarantee strict release-
date ordering; the inclusive yearly scan also recovers releases that Spotify
indexes late. Across a year boundary, the previous check date is retained for
one run so late December releases are not lost. Spotify artist mappings are
reused after the first check. When a name has multiple exact matches, or only
inexact search results, the CLI displays popularity and follower context and
saves the chosen mapping. Choose `n` from that prompt to enter a different
Spotify search string; the new candidates can be searched repeatedly and do
not need to match the Last.fm spelling. Choose `p` to permanently skip an
artist that has no useful Spotify mapping; durable skips live under
`skipped_artists` in
the shared `release_check` state namespace, where they can also be removed
manually. Artist mappings and permanent artist skips are saved during dry runs.

Before checking releases, Wine Cellar is normalized to one track per primary
Spotify artist while preserving playlist order and keeping each artist's first
track. Artists represented there are not prompted or added again in Wine
Cellar. New Vintage remains independent: eligible top-50 releases can still be
reviewed and added there even when their artist already occupies Wine Cellar.
The routine also loads owned playlists once and treats an artist as a classical
composer only when the existing strict matcher finds a playlist whose name
starts with `[CD]`. Those composers are completed without querying their
Spotify release catalogs, since new catalog entries are re-recordings rather
than new works. For every otherwise eligible release, its first track in Spotify
track-list order is considered under these rules:

- Ranks 1-20: albums, EPs, live albums, deluxe editions, and standalone singles.
- Ranks 21-50: albums, EPs, live albums, and deluxe editions. Singles enter Wine
  Cellar only when their first track belongs to an announced future album or EP.
- Rank 51 onward: primary-artist studio albums and EPs. Live releases, deluxe
  editions, compilations, remasters, and reissues are excluded. Singles require
  the same future-record evidence.

Eligible albums and EPs by ranks 1-50 are also represented in New Vintage by
their first track. Standalone singles enter New Vintage only for ranks 1-20.
Singles outside the top 20 that cannot yet be tied to an unreleased record are
presented for review. They can be added to Wine Cellar immediately, kept pending
for reconsideration during later checks, skipped permanently, or left at the
current prompt by quitting. Keeping one pending remains the cautious default and
works even when the original single is older than the new check window.

Immediately before an eligible track is added, the CLI displays the artist,
release type and date, first track, and every destination that still needs it.
Live and deluxe releases are marked prominently. Press Enter to add, `s` to
skip that release permanently, or `q` to stop and resume from that release
later. No prompt is shown when the track is already present in every applicable
destination.

Inspect the complete plan without changing Spotify playlists or persisting any
release decisions:

```console
uv run spotify-manager check-new-releases --dry-run
just check-new-releases --dry-run
```

Unlike most dry runs in this project, this one does persist safe inputs for later
checks: new Last.fm scrobbles are backed up and merged into the canonical history,
confirmed Last.fm-to-Spotify artist mappings are saved, and permanent artist skips
are recorded. Playlist additions, permanent release skips, processed-release
state, and release audit events remain dry-run only.

Then run it for real:

```console
uv run spotify-manager check-new-releases
just check-new-releases
```

Real runs checkpoint every release decision in the shared `release_check`
namespace. Read-only artist progress and newly learned mappings are batched into
100-artist checkpoints so long scans remain comfortably below Hugging Face's
hourly dataset-commit limit; dry-run mappings use the same batching. Quitting
from an artist
prompt, pressing Ctrl-C, or encountering an API failure leaves the active run
ready to resume. Exact playlist actions and filtered-release reasons are kept
in `spotify_manager/files/release_check_log.jsonl`. Track ids and normalized
artist/title identities are both checked before additions, so existing playlist
tracks and duplicate selections are not added twice.

The web card follows the same dry-run default and exposes artist mappings,
custom Spotify searches, and release approvals as a reconnectable background
job. Reloading the page restores its current prompt and logs. The authenticated
browser also stores the latest versioned state checkpoint and restores it when
it is newer than the shared copy. Server fingerprint checks prevent stale or
concurrent restoration, and any accepted restore writes through the central
state service. Clearing browser site data removes this additional recovery copy;
the authoritative namespace and its Hub revision history remain intact.

```text
POST /commands/check-new-releases?dry_run=true
GET  /commands/check-new-releases-jobs
GET  /commands/check-new-releases-jobs/{job_id}
POST /commands/check-new-releases-jobs/{job_id}/choice
POST /commands/check-new-releases-jobs/{job_id}/cancel
GET  /commands/check-new-releases-state
PUT  /commands/check-new-releases-state
```

### `fill-queue-from-lastfm`

Rebuilds Last.fm-style artist recommendations for *The Queue*. The shared
scrobble history is refreshed first, then a weekly rotating mix of recent,
annual, and all-time artists is sent to Last.fm `artist.getSimilar`. Artists
already present in the listening history, a previous successful Queue fill,
*The Queue*, *The Queue 2*, *New Kids on the Block*, or *The Queue 3* are
excluded.

Spotify artist mappings are automatic for one exact result and interactive
when ambiguous, including a custom-search option. The selected artist is
followed and represented by their first unliked primary-artist Spotify top
track. Mappings, weekly Last.fm responses, and each completed addition are
persisted so an interrupted run can continue without repeating expensive API
work.

The default is 20 artists. Use either a different count or a maximum playlist
length, but not both:

```console
uv run spotify-manager fill-queue-from-lastfm --dry-run
just fill-queue-from-lastfm --dry-run

just fill-queue-from-lastfm --count 10
just fill-queue-from-lastfm --max-playlist-length 2400
```

The web card offers the same Count/Cap modes, dry-run default, Spotify artist
mapping choices, custom searches, live logs, cancellation, and reload recovery:

```text
POST /commands/fill-queue-from-lastfm?count=20&dry_run=true
GET  /commands/fill-queue-from-lastfm-jobs
GET  /commands/fill-queue-from-lastfm-jobs/{job_id}
POST /commands/fill-queue-from-lastfm-jobs/{job_id}/choice
POST /commands/fill-queue-from-lastfm-jobs/{job_id}/cancel
```

### `flush-queue`

Advances the first 10 unique artists in *The Queue*, preserving playlist order.
For each artist, Spotify's live top-10 window is followed in popularity order.
Already-liked tracks count toward that window but are skipped instead of being
queued again, and only tracks crediting the artist first are eligible.

An artist is promoted immediately to *The Queue 2* upon reaching six live liked
tracks anywhere in their primary-artist catalog. At the end of the top-10
window, five liked top tracks also trigger promotion. The Queue 2 marker is the
first primary-artist track of the established top-ranked album or EP. Artists
below the endpoint threshold are unfollowed; their most popular liked track is
added to *Unlucky Ones*, when one exists.

The same cautious dry-run-first routine is available in the web card as a
reconnectable background job:

```text
POST /commands/flush-queue?dry_run=true
GET  /commands/flush-queue-jobs
GET  /commands/flush-queue-jobs/{job_id}
POST /commands/flush-queue-jobs/{job_id}/cancel
```

```console
uv run spotify-manager flush-queue --dry-run
just flush-queue --dry-run

uv run spotify-manager flush-queue
just flush-queue
```

The 2,400-track emergency cap mode is intentionally excluded for now. Real
runs checkpoint every planned artist transition in the shared `queue`
namespace; recommendations and exact flush outcomes are appended to
`spotify_manager/files/queue_log.jsonl`.

### `flush-new-kids`

Fills *New Kids on the Block* to 10 tracks from the top of *The Queue 2*,
then advances each existing, accepted artist once. Configure
`NEW_KIDS_ON_THE_BLOCK_PLAYLIST`, `THE_QUEUE_2_PLAYLIST`,
`GREAT_DISCOVERIES_2026_PLAYLIST`, `UNLUCKY_ONES_PLAYLIST`, and
`DISCOGRAPHY_NEWFOUNDLAND_PLAYLIST` with Spotify URLs, URIs, or ids.

Before transferring a new artist, choose up to four distinct releases in listening
order. Studio albums and EPs appear first; singles, compilations and live releases
can be shown independently. Available releases are listed oldest first, then
alphabetically by title for equal dates, in web and CLI. Partial dates use the
first day of their year/month for ordering; unknown dates come last. This does
not reorder the listening plan you choose or an existing saved plan. A shorter
plan requires explicit confirmation. The Queue 2 album counts only if selected. The accepted plan is saved before transfer;
the first chosen release starts at its first playable primary-artist track. The
source is removed only after the destination is secured, and the new marker stays
on that first track until the next invocation.

At a fresh run, existing artists without a plan are prompted to migrate before
transfers or advancement. Their current album is included and can be placed
anywhere in the order. Earlier entries count as completed; listening continues
from the track already in the playlist. Accepted migrations are saved separately
after a one-time namespace backup, so quitting or restarting does not lose earlier
choices. Skip defers that artist for this invocation. Saved active runs resume
before migration begins. Uncertain current editions require an explicit choice
and uniquely identified track. See the [migration guide](docs/improvements/12_NEW_KIDS_PLAN_MIGRATION.md)
for the full interaction and recovery contract.

Within a chosen release, tracks follow Spotify disc and track order and must
credit that release's primary artist first. Three consecutive live-unliked tracks
jump to the first later liked track when one exists; otherwise the release ends.
At a release boundary, the usual live 50% rule saves or unsaves the completed
release, then progression starts the next exact release in the saved order.
Scrobbles cannot skip, reorder or finish a plan. Missing pinned releases stop for
resolution rather than silently substituting another edition. Existing logical
composer routes retain their identity and performer markers.

The shared canonical Last.fm history is still refreshed before real and dry runs,
but does not determine planned New Kids progression. After the last chosen release,
the canonical primary-artist discography is assessed live. Artists with at least
one liked track reach the current year's *Great Discoveries* and *Newfoundland*
when they have at least 18 liked tracks, 3 saved releases of any kind, every album
saved, or every track liked. EPs, singles, live releases and compilations neither
count toward nor block the every-album condition. Other artists with likes are
added to *Unlucky Ones* using their most popular liked track and then unfollowed.
Artists with no liked tracks are simply unfollowed. The promotion marker is the
first primary-artist track of the earliest eligible release.

Custom Python selectors without the explicit editor retain the legacy history
and composer-choice behavior; standard web/CLI execution uses the plans above.

Preview the run without changing Spotify or durable progress:

```console
uv run spotify-manager flush-new-kids --dry-run
just flush-new-kids --dry-run
```

Apply it:

```console
uv run spotify-manager flush-new-kids
just flush-new-kids
```

Real runs use the shared `new_kids` namespace to resume active playlist
mutations, accepted release plans, migration backups and unliked-track streaks
after interruption. The routine reads
`spotify_manager/files/lastfmstats-man-et-arms.json` after refreshing its live
delta. Decisions and mutations are appended to
`spotify_manager/files/new_kids_log.jsonl`. Beginning in 2027, the routine
creates `Great Discoveries YEAR` automatically and stores its id in the same
namespace. Spotify's API cannot place playlists in folders, so a new yearly
playlist must be moved into the desired folder manually.

The web card appears in *Discovery Tracks* immediately above New Wine. It
defaults to dry-run mode, provides the ordered plan editor and optional release
categories, retains live logs behind the terminal control, and reconnects
to an active run after a page reload:

```text
POST /commands/flush-new-kids?dry_run=true
GET  /commands/flush-new-kids-jobs
GET  /commands/flush-new-kids-jobs/{job_id}
POST /commands/flush-new-kids-jobs/{job_id}/choice
POST /commands/flush-new-kids-jobs/{job_id}/cancel
```

### `flush-queue-2`

Fills *New Kids on the Block* to 10 tracks from the top of *The Queue 2*, then
advances the first 10 artists still in Queue 2 once. Transfers use the same
explicit New Kids plan editor described above. Existing New Kids artists
migrate only when running New Kids.

Artists remaining in Queue 2 retain ranked release choices and the existing
primary-artist track rules: three consecutive unliked tracks jump to the next
later liked track when available, and release boundaries apply the live 50%
library decision before an interactive ranked-release choice.

Artists remaining in Queue 2 use current-calendar-year played-release evidence
in `spotify_manager/files/lastfmstats-man-et-arms.json`; transferred artists use
their explicit New Kids plans. A Queue 2 release counts after at least three
distinct tracks and all currently liked tracks have been scrobbled. Queue 2 refreshes
and persists the live Last.fm delta before touching either playlist. An artist
with two releases satisfying the scrobble rule therefore continues with release
three instead of restarting. Queue 2 has its own resumable active-run checkpoint
in the shared `new_kids` namespace and its own audit trail at
`spotify_manager/files/queue_2_log.jsonl`. A saved Queue 2 run and a saved New
Kids run cannot be advanced simultaneously.

Artists completing their fourth Last.fm-confirmed release while still in Queue 2 are
assessed immediately using the same four criteria as New Kids. Qualifying
artists reach the current year's *Great Discoveries* and *Newfoundland*;
artists with likes that do not qualify reach *Unlucky Ones* and are unfollowed,
while artists without likes are simply unfollowed. The special 1200-track cap
mode is intentionally not part of this command yet.

Classical-composer progression in Queue 2 requires an owned works playlist whose
name begins with the exact `[CD]` prefix and contains the composer's full name or
an unambiguous surname. Surname-only matching permits generic catalogue words
such as `complete`, `chronological` and `works`, but rejects another person's
name. Unprefixed playlists remain ordinary playlists. A matched works playlist
is followed in stored Spotify order for 40 tracks. Existing composer routes
remain attached to their logical artist when New Kids plans are migrated.

Preview the next daily run:

```console
uv run spotify-manager flush-queue-2 --dry-run
just flush-queue-2 --dry-run
```

Apply it:

```console
uv run spotify-manager flush-queue-2
just flush-queue-2
```

The web card sits directly below New Wine in *Discovery Tracks*. It uses the
same dry-run-first release chooser, progress meter, terminal log, cancellation,
and reload reconnection behavior:

```text
POST /commands/flush-queue-2?dry_run=true
GET  /commands/flush-queue-2-jobs
GET  /commands/flush-queue-2-jobs/{job_id}
POST /commands/flush-queue-2-jobs/{job_id}/choice
POST /commands/flush-queue-2-jobs/{job_id}/cancel
```

### `flush-queue-3`

Advances the first 10 unique artists in *The Queue 3* once through their studio
discographies. Configure `THE_QUEUE_3_PLAYLIST` with a Spotify URL, URI, or id.
Tracks advance automatically in Spotify disc and track order. At a release
boundary, the CLI shows the completed and next chronological album or EP for
confirmation, then applies the usual live 50% liked-track decision to save or
unsave the completed release. Saved editions are preferred over plain editions,
and plain editions over decorated reissues. Singles, live releases, and
compilations are excluded.

For composers with an ordered works playlist, Queue 3 looks only among
playlists owned by the authenticated Spotify user whose title begins with
`[CD]` and contains the composer's full name or an unambiguous surname.
Surname-only titles containing another person's name are rejected. Unprefixed
playlists are ignored. One match is used automatically; ambiguous owned matches are
prompted once and the selection is persisted. The routine then advances in the
playlist's literal Spotify order, retaining the composer identity even when
Spotify credits a performer as the next track's primary artist.

At the start of the first live run in each calendar year, the command finds the
playlist named exactly `Great Discoveries PREVIOUS_YEAR` among the user's owned
Spotify playlists and appends one existing marker for every artist not already
represented in Queue 3. Dry runs preview this automatic import without marking
it complete. The completed import year is persisted, while partial imports
remain idempotent because membership is checked by primary artist.

The same import can be triggered independently, without advancing any Queue 3
artists. It uses the same annual completion marker, so running it before the
automatic flush prevents a duplicate import:

```console
uv run spotify-manager import-queue-3-previous-year --dry-run
just import-queue-3-previous-year --dry-run

uv run spotify-manager import-queue-3-previous-year
just import-queue-3-previous-year
```

Preview the annual import and ten artist transitions:

```console
uv run spotify-manager flush-queue-3 --dry-run
just flush-queue-3 --dry-run
```

Apply them:

```console
uv run spotify-manager flush-queue-3
just flush-queue-3
```

The replacement track is added before the previous marker is removed. Reaching
the final track of the final eligible release removes the artist from Queue 3.
Runs checkpoint after every completed artist in the shared `queue_3` namespace;
annual imports and transitions are recorded in
`spotify_manager/files/queue_3_log.jsonl`.

The web app exposes the same reconnectable dry-run and live workflow, including
release-boundary confirmations, owned composer-playlist choices, progress, and
logs:

```text
POST /commands/flush-queue-3?dry_run=true
POST /commands/import-queue-3-previous-year?dry_run=true
GET  /commands/flush-queue-3-jobs
GET  /commands/flush-queue-3-jobs/{job_id}
POST /commands/flush-queue-3-jobs/{job_id}/choice
POST /commands/flush-queue-3-jobs/{job_id}/cancel
```

### `flush-new-wine`

Advances every track present at the start of a *New Wine from Old Bottles*
flush exactly once. Configure `NEW_WINE_FROM_OLD_BOTTLES_PLAYLIST` and
`SAUVIGNON_TERRE_NEUVE_PLAYLIST` with Spotify playlist URLs, URIs, or ids.
Configure `WINE_CELLAR_PLAYLIST` the same way for the post-flush refill.

Album and EP tracks follow Spotify's disc and track order automatically. When
the current item is a single, the CLI scans the primary artist's complete
Spotify catalog and shows the releases from the current year, including each
release's type, date, and track count. You can select a release, drop the
current single, skip it for this run, or quit. When the current single is the
artist's only release that year, it is dropped automatically. Switching to a
different release always starts at its first track, even when the single also
appears on that release.

Liked status is read live from Spotify. At three consecutive unliked tracks,
including the current track, the routine advances to the first later liked
track and restarts the streak. The release is dropped only after three
consecutive unliked tracks following its final liked track. A dropped release
is also unsaved when it does not meet the usual whole-track 50% rule, including
the existing odd-track rounding behavior. At either an album/EP drop or its
final track, the release picker offers the artist's other releases from the
current year. Selecting one starts it from its first track with a fresh unliked
streak; Finish completes the current endpoint without a follow-up. Reaching the
final track of an album or EP still adds its first track to *Sauvignon
Terre-Neuve*. Singles are never added there and simply complete. Any required
addition succeeds before the previous New Wine track is removed.

After a completed flush, the command recounts New Wine live and fills any
available slots up to 10 from the top of Wine Cellar. Each selected track is
added to New Wine before it is removed from Wine Cellar. The refill is part of
the saved run, so an interruption between those operations resumes without
advancing or adding the transferred track twice.

Inspect the full plan first:

```console
uv run spotify-manager flush-new-wine --dry-run
just flush-new-wine --dry-run

# Ask whether each current Album/EP track is its canonical endpoint.
uv run spotify-manager flush-new-wine --dry-run --choose-album-endpoints
just flush-new-wine --dry-run --choose-album-endpoints
```

Then apply it:

```console
uv run spotify-manager flush-new-wine
just flush-new-wine
```

Use `--no-discovery` to refill only from primary artists with at least 18 live
Liked Songs or at least 3 live saved albums. The local
`liked_tracks_total.json` and `albums_total_new.json` mirrors supply candidate
Spotify ids, and each candidate's current status is checked through Spotify's live API
in batches of 10 before the artist qualifies. Ineligible entries remain in
Wine Cellar while the command continues through the playlist in its existing
order. If that recovery pass cannot fill New Wine to 10 tracks, No Discovery
turns off for the remaining capacity and normal Wine Cellar transfers continue.
Explicit skips and pending transfers are preserved. A source with insufficient
records still reports the actual final size:

```console
uv run spotify-manager flush-new-wine --no-discovery
just flush-new-wine --no-discovery
```

Real runs snapshot their starting playlist in the shared `new_wine` namespace,
save after every mutation, and resume that batch after an interruption without
advancing completed entries again. Consecutive-unliked streaks are carried to
the next selected track.
Every real or dry-run result is appended to
`spotify_manager/files/new_wine_flush_log.jsonl`; dry runs do not change
Spotify, the generated library mirrors, or restart state.

The web UI places New Wine immediately below Genre Reveal and defaults to
dry-run mode. It also exposes the no-discovery refill and album-endpoint modes
as checkboxes and shows the Wine Cellar transfer summary when the run finishes.
An early canonical endpoint excludes later bonus, live, remix, deluxe-disc,
and other non-canonical tracks from the keep/remove calculation, completes the
album or EP into Sauvignon, and enables the usual follow-up-release choice.
Its background job retains the selected mode, logs, pending choices, and refill
results across page reloads:

```text
POST /commands/flush-new-wine?dry_run=true&no_discovery=false&choose_album_endpoints=false
GET  /commands/flush-new-wine-jobs
GET  /commands/flush-new-wine-jobs/{job_id}
POST /commands/flush-new-wine-jobs/{job_id}/choice
POST /commands/flush-new-wine-jobs/{job_id}/cancel
```

### `flush-slow-listening`

Advances at most the first two current entries in *Slow Listening*. Configure
`SLOW_LISTENING_PLAYLIST` with its Spotify playlist URL, URI, or id. The command
does not count plays or scrobbles; run it only after completing the five
listens manually.

For each entry, the primary artist's studio albums and studio EPs are followed
chronologically, with tracks ordered by disc and track number. Singles, live
releases, compilations, soundtracks, remix collections, and similar non-studio
releases are excluded. Equivalent deluxe and reissued editions are collapsed:
a saved edition is preferred first, then a plain edition. The CLI shows the
next proposed track and offers to add it, skip that candidate and inspect the
following track, or quit; Enter adds the displayed track by default. Skipped
candidates are remembered if the run is resumed. Only when the search crosses
from one release to another does the CLI ask how to order any same-date
releases needed for that transition. The answer is remembered for later runs.

Inspect both transitions without changing Spotify:

```console
uv run spotify-manager flush-slow-listening --dry-run
just flush-slow-listening --dry-run
```

Then apply them:

```console
uv run spotify-manager flush-slow-listening
just flush-slow-listening
```

The replacement is added before the previous track is removed. After the final
track of the final eligible release, the artist leaves Slow Listening without
any follow or library changes, and the CLI pauses while you add a replacement
artist. Real runs resume from
the shared `slow_listening` namespace; every real or dry-run transition is appended to
`spotify_manager/files/slow_listening_flush_log.jsonl`.

The web UI places Slow Listening directly below New Wine. It exposes the same
candidate-track choices, equal-date release ordering, completion
acknowledgement, dry-run default, progress logs, cancellation, and reconnects
to an active prompt after a page reload:

```text
POST /commands/flush-slow-listening?dry_run=true
GET  /commands/flush-slow-listening-jobs
GET  /commands/flush-slow-listening-jobs/{job_id}
POST /commands/flush-slow-listening-jobs/{job_id}/choice
POST /commands/flush-slow-listening-jobs/{job_id}/cancel
```

### `flush-requeue-for-a-dream`

Advances the artist represented by the first track in *Requeue for a Dream*.
Configure `REQEUEUE_FOR_A_DREAM_PLAYLIST` with its Spotify URL, URI, or id. The
setting name preserves the spelling currently used in `.env`.

The routine loads the primary artist's studio albums and EPs chronologically
using the same filtering and edition preferences as Slow Listening. It adds the
first track of the next release in Spotify disc/track order, then removes the
old playlist track. If that release's first track is already present, it is not
duplicated. When the current release is the final eligible release, the old
track is removed without adding a replacement; the artist is not unfollowed
and no albums are changed. Empty playlists and releases that cannot be mapped
safely are left unchanged.

Preview the transition:

```console
uv run spotify-manager flush-requeue-for-a-dream --dry-run
just flush-requeue-for-a-dream --dry-run
```

Apply it:

```console
uv run spotify-manager flush-requeue-for-a-dream
just flush-requeue-for-a-dream
```

A real run rechecks the playlist head immediately before changing Spotify. The
replacement is always added before the old track is removed, making a retry
safe if removal is interrupted. Completed real decisions are appended to
`spotify_manager/files/requeue_for_a_dream_log.jsonl`.

The web card sits directly below Something Old and starts in dry-run mode. It
shows the current and next releases, the selected first track, the projected or
actual playlist length, and live retry logs. An active job and its logs are
restored after a page reload.

```text
POST /commands/flush-requeue-for-a-dream?dry_run=true
GET  /commands/flush-requeue-for-a-dream-jobs
GET  /commands/flush-requeue-for-a-dream-jobs/{job_id}
POST /commands/flush-requeue-for-a-dream-jobs/{job_id}/cancel
```

### `plan-discographies`

Builds the next discography batch from `DISCOGRAPHY_NEWFOUNDLAND_PLAYLIST`,
`DISCOGRAPHY_MEMORY_LANE_PLAYLIST`, and `DISCOGRAPHY_REQUEUE_PLAYLIST`. Artists
are read from each marker track's primary artist and duplicates are collapsed
without changing playlist order.

For every artist considered, the command shows a chronological release table.
The default selection contains canonical studio albums and EPs, preferring
saved or plain editions; live records, compilations, soundtracks, and other
non-studio albums can be opted in by entering their release numbers. True
singles are excluded. The planner follows the persisted queue priority and
searches the queues silently by their default counts, prompting only for artists
actually selected for the batch. A new state starts with *The Requeue*. Starting
priority then rotates by run through *The Requeue*, *Memory Lane*,
*Newfoundland*, and back to *The Requeue*, independently of the additional
queues used to fill that run's release slots.

When *Memory Lane* is empty and the planner reaches it, the command supplies
one artist from the durable Last.fm scrobble history. It uses the same rule as
Palace of Memory's historical albums: Random.org chooses one populated date no
later than December 31 of the previous year, artists on that date are ranked by
scrobble count, and the Random.org response timestamp's seconds select a wrapped
position in that ranking. The selected Last.fm name must match Spotify exactly;
if several exact-name artists exist, the CLI or web app asks which one to use.
Random.org is not contacted when Memory Lane is nonempty or when the current
batch fills before that queue is visited.

```console
uv run spotify-manager plan-discographies --dry-run
just plan-discographies --dry-run
```

Without `--dry-run`, a final confirmation removes every marker track for the
shown primary artists from all three source playlists. When an artist is
removed from Newfoundland, any primary-artist markers in
`THE_QUEUE_3_PLAYLIST` are removed in the same operation. Each completed
removal is logged in `spotify_manager/files/discography_routine_log.jsonl`,
including the exact selected releases. The next queue is saved atomically in
the shared `discography` namespace.

```console
uv run spotify-manager plan-discographies
just plan-discographies
```

The web card appears immediately below **New release check**. It exposes the
same default release checklist, optional live/compilation selections, fractional
day totals, and final marker-removal confirmation. Its background job can be
reconnected after a page reload through:

```text
POST /commands/plan-discographies
GET  /commands/plan-discographies-jobs
GET  /commands/plan-discographies-jobs/{job_id}
POST /commands/plan-discographies-jobs/{job_id}/choice
POST /commands/plan-discographies-jobs/{job_id}/cancel
```

### `fill-palace-of-memory`

Adds the first tracks of ten albums to *Palace of Memory*: five from the saved
album mirror's Spotify-style alphabetical order, followed by five selected from
Last.fm history. Configure `PALACE_OF_MEMORY_PLAYLIST` with its Spotify URL,
URI, or id.

Every run first rebuilds `albums_total_new.json` from the complete live saved
albums endpoint. A changed mirror is replaced atomically and the previous file
is retained under `spotify_manager/files/palace_of_memory_album_backups/`.
Refresh counts are recorded in `palace_of_memory_album_refresh_log.jsonl`, even
when the mirror is already current. This preflight also happens during a dry
run so the alphabetical selection always uses live data.

The alphabetical half resumes from the shared `palace_of_memory` namespace,
wrapping at the end of the saved list. The cursor advances only after a successful real
playlist update. Override its starting point with `--alphabetical-start`, using
a 1-based position in the refreshed mirror, a Spotify album id/URI/URL, an exact
album title, or `Artist - Album`. A successful real run persists the position
after those five albums as the new cursor; a dry run only previews the override.
For the historical half, Random.org chooses five unique dates with album-bearing
scrobbles between November 27, 2007 and December 31 of the previous year. Only
the Random.org response timestamp's seconds are used: the zero-based seconds
value selects from each date's albums ranked by scrobble count, wrapping when
the date has fewer albums.

To correct only the durable cursor without selecting albums or changing the
playlist, give its 1-based position in the freshly rebuilt saved-album mirror:

```console
just fill-palace-of-memory --set-alphabetical-cursor 250
```

This stores position 250 as the next alphabetical album and exits. The live
saved-album refresh still runs first so the position refers to current data.

Historical albums prefer a matching edition already present in the refreshed
saved-album mirror. Otherwise, Spotify search requires an exact normalized
artist match and at least 90% album-name similarity. The routine preserves
Spotify disc/track order, adds only the first playable track, and does not
duplicate a track already in the playlist or selected elsewhere in the batch.
The playlist is rechecked immediately before a real addition.

Preview the album selection without changing Spotify or the cursor:

```console
uv run spotify-manager fill-palace-of-memory --dry-run
just fill-palace-of-memory --dry-run
```

Preview a corrected alphabetical starting point before persisting it:

```console
just fill-palace-of-memory --dry-run --alphabetical-start "Artist - Album"
just fill-palace-of-memory --alphabetical-start 250
```

Apply it:

```console
uv run spotify-manager fill-palace-of-memory
just fill-palace-of-memory
```

Completed real runs are appended to
`spotify_manager/files/palace_of_memory_log.jsonl` with the Random.org trace,
album matches, exact first tracks, and playlist counts.

The web card sits directly below Requeue for a Dream. It supports dry runs,
manual alphabetical starts, cursor-only adjustments, cancellation, live album
refresh and retry logs, and restoration of an active job after a page reload.
Cursor-only adjustments update the same shared namespace used by the CLI and do
not read or change the playlist.

```text
POST /commands/fill-palace-of-memory
GET  /commands/fill-palace-of-memory-jobs
GET  /commands/fill-palace-of-memory-jobs/{job_id}
POST /commands/fill-palace-of-memory-jobs/{job_id}/cancel
```

### `daily-mind-radio`

Selects one scrobble from today's date in the previous year, then from the
same calendar date at five-year intervals back through the earliest year in
the Last.fm export. In 2026, for example, the target years are 2025, 2020,
2015, and 2010; in 2028 they are 2027, 2022, 2017, 2012, and 2007. Dates with
no scrobbles are skipped.

One Random.org response timestamp determines the Last.fm page, direction, and
position for every populated anniversary date. The selected tracks use the
same Spotify matching, liked-track preference, album exception, and duplicate
handling as `blast-from-the-past`, and are added to the playlist configured by
`DAILY_MIND_RADIO_PLAYLIST`.

```console
uv run spotify-manager daily-mind-radio
just daily-mind-radio

uv run spotify-manager daily-mind-radio --dry-run
just daily-mind-radio --dry-run
```

On February 29, years without that date are skipped rather than substituted
with February 28. Random.org is not contacted when none of the anniversary
dates contains a scrobble.

The web UI provides the same routine directly below Blast from the Past, with a
checked-by-default dry-run switch. It runs in the background, shows the
anniversary dates, skips, match results, and logs, and reconnects after a page
reload. The API's `dry_run` query parameter defaults to `true`:

```text
POST /commands/daily-mind-radio
GET  /commands/daily-mind-radio-jobs
GET  /commands/daily-mind-radio-jobs/{job_id}
```

### `refresh-spotify-tokens`

Authenticates or force-refreshes every configured Spotify application. Run
this locally before deploying multi-app rotation to create one OAuth cache per
app. A browser login is requested for any app that does not have a cache yet.

```console
uv run spotify-manager refresh-spotify-tokens
just refresh-spotify-tokens
```

The conventional cache files are
`spotify_manager/auth/spotipy_token_cache.json` and
`spotipy_token_cache_app5.json` through `spotipy_token_cache_app8.json` in the
same directory. They are ignored by Git and Docker.

## Review commands

### `artist-stats`

Prints live Liked Songs and Saved Albums counts. Identify the artist by an
exact Spotify name or Spotify id:

```console
uv run spotify-manager artist-stats "Miles Davis"
just artist-stats "Miles Davis"

uv run spotify-manager artist-stats --artist-id SPOTIFY_ARTIST_ID
just artist-stats --artist-id SPOTIFY_ARTIST_ID
```

### `album-decision`

Evaluates whether an album meets the liked-track threshold using a fresh
Spotify track list and live Liked Songs status. Use an exact Spotify name or
`--album-id`; `--artist` disambiguates duplicate album names.

```console
uv run spotify-manager album-decision "Kind of Blue" --artist "Miles Davis" --threshold 0.5
just album-decision "Kind of Blue" --artist "Miles Davis" --threshold 0.5
```

The web **Library instruments** accept a name, raw Spotify id, Spotify URI, or
Spotify share link in one field. Album evaluation keeps its threshold control;
when a name is ambiguous, paste the share link for the intended album.

### `review-album-limits`

Starts from `albums_total_new.json` and verifies that each candidate is still
saved before reviewing it. Approved removals update Spotify and the local
copy. Decisions and removals are logged and resumable. Zero-liked albums are
removed automatically after a live liked-track check.

```console
uv run spotify-manager review-album-limits --threshold 0.5
just review-album-limits --threshold 0.5
```

The command also accepts `--no-cache` and `--refresh-cache`.

### `recover-removed-albums`

Audits the removal log for additional credited artists and future-dated
releases. It checks follow and save membership live for the records it acts on.
Start with `--dry-run`; use `--limit` to process a small batch.

```console
uv run spotify-manager recover-removed-albums --dry-run --limit 25
just recover-removed-albums --dry-run --limit 25
```

### `review-artists`

Reviews `artists_total.json`, uses the local liked tracks for candidate selection,
unfollows eligible zero-liked artists, and places
a selected track in the configured queue tier without moving artists that
should remain in an existing tier. Before sending a new or pending unfollow,
the routine scans Spotify's saved tracks for current artist credits. If the scan
cannot verify the whole list, the unfollow stays pending. The workflow is logged
and resumable.

```console
uv run spotify-manager review-artists --limit 25
just review-artists --limit 25
```

Use `--refresh-cache` to discard cached catalog candidates before reviewing.

## Development recipes

| Recipe | Purpose |
| --- | --- |
| `just install` | Sync `.venv` from `uv.lock`. |
| `just format` | Format the package and apply Ruff fixes. |
| `just lint` | Run Ruff lint and formatting checks. |
| `just lint-ruff` | Run only the Ruff linter. |
| `just lint-ruff-format` | Run only the Ruff formatting check. |
| `just lint-mypy` | Type-check the package and automation; domain/application settings are strict by default. |
| `just lint-inner` | Strictly type-check business rules, native adapters and their tests. |
| `just test-architecture` | Check inward dependencies, cycles, direct calls and the quality guards. |
| `just lint-audit` | Audit dependencies with `pip-audit`. |
| `just test` | Run lint and randomized tests with independent statement/branch coverage floors. |
| `just ci-test` | Also run package/strict typing and emit JUnit. `PYTEST_REPORT_PATH` overrides `test_report.xml`; `COVERAGE_REPORT_PATH` overrides `build/reports/coverage.json`. |
| `just clean` | Remove build, bytecode, test, and coverage artifacts. |
| `just clean-build` | Remove package build artifacts. |
| `just clean-pyc` | Remove Python bytecode and editor backup files. |
| `just clean-test` | Remove pytest and coverage artifacts. |

## Required Space secrets

| Secret | Purpose |
| --- | --- |
| `APP_PASSWORD` | Shared password for the web UI / API. |
| `APP5_CLIENT_ID` | Client ID for `python-spotify-manager5`, the Space's sole Spotify app. |
| `APP5_CLIENT_SECRET` | Matching App 5 client secret. |
| `SPOTIPY_REDIRECT_URI` | Spotify app redirect URI. Use an explicit loopback IP for local auth, e.g. `http://127.0.0.1:8080/callback`; it must match your Spotify dashboard. |
| `APP5_SPOTIPY_CACHE_JSON` | The OAuth cache issued to App 5, which enables headless authentication. |
| `ALBUMS_TO_ADD` | App setting (integer). |
| `LIMIT` | App setting (integer). |
| `THE_QUEUE_PLAYLIST` | Spotify URL or id for the 1-5 liked-track queue. |
| `THE_QUEUE_2_PLAYLIST` | Spotify URL or id for the 6-17 liked-track queue. |
| `THE_QUEUE_3_PLAYLIST` | Spotify URL or id for the 18+ liked-track queue. |
| `NEW_KIDS_ON_THE_BLOCK_PLAYLIST` | Spotify URL or id for the four-release artist discovery rotation. |
| `GREAT_DISCOVERIES_2026_PLAYLIST` | Spotify URL or id seeding the yearly Great Discoveries destinations. |
| `UNLUCKY_ONES_PLAYLIST` | Spotify URL or id receiving the most popular liked track from unsuccessful artist reviews. |
| `DISCOGRAPHY_NEWFOUNDLAND_PLAYLIST` | Spotify URL or id receiving qualifying completed New Kids artists. |
| `DISCOGRAPHY_MEMORY_LANE_PLAYLIST` | Spotify URL or id for the Memory Lane discography queue. |
| `DISCOGRAPHY_REQUEUE_PLAYLIST` | Spotify URL or id for The Requeue discography queue. |
| `BLAST_FROM_THE_PAST_PLAYLIST` | Spotify URL or id for Friday Routine recovery tracks. |
| `DAILY_MIND_RADIO_PLAYLIST` | Spotify URL or id for anniversary recovery tracks. |
| `GENRE_REVEAL_PLAYLIST` | Spotify URL or id that receives each genre playlist's first ten tracks. |
| `FOUND_ART_PLAYLIST` | Spotify URL or id for the Found Art recommendation playlist. |
| `NEW_WINE_FROM_OLD_BOTTLES_PLAYLIST` | Spotify URL or id for releases being advanced track by track. |
| `WINE_CELLAR_PLAYLIST` | Spotify URL or id receiving newly discovered release first tracks and feeding New Wine. |
| `NEW_VINTAGE_PLAYLIST` | Spotify URL or id receiving eligible top-50 release first tracks. |
| `SAUVIGNON_TERRE_NEUVE_PLAYLIST` | Spotify URL or id receiving the first track of completed albums and EPs. |
| `SLOW_LISTENING_PLAYLIST` | Spotify URL or id for the two-track-per-day deep-listening rotation. |
| `SOMETHING_OLD_NEW_PLAYLIST` | Spotify URL or id for the alternating Something Old, Something New slot. |
| `REQEUEUE_FOR_A_DREAM_PLAYLIST` | Spotify URL or id for the chronological discography queue. |
| `PALACE_OF_MEMORY_PLAYLIST` | Spotify URL or id receiving five alphabetical and five historical album first tracks. |
| `LASTFM_API_KEY` | Read-only Last.fm API key used to refresh scrobble history. |
| `LASTFM_USERNAME` | Last.fm username associated with the canonical scrobble export. |

> This Space should be **Private**: the repository contains your personal
> library export files.


### New Year's Routines

The top cockpit panel previews or applies the complete retrospective for the
previous calendar year. Dry run is enabled by default. The workflow first fully
rebuilds Last.fm history from the API, so old edits and deletions are reflected.
It then:

1. Creates or updates `top 50 YEAR tracks` in scrobble rank order and adds those
   tracks to the end of **a blast from the past** in rank order, including repeats.
2. Creates or updates `top 20 YEAR albums` using each album's first track and adds
   those tracks to **palace of memory**.
3. Moves representative tracks for the top five artists to the top of
   **memory lane**, reusing an existing artist marker when available.
4. Runs the existing previous-year **Great Discoveries → the queue 3** import.
5. Appends every playable track from **Obsessions YEAR** to **a blast from the past**
   in playlist order, including repeats and tracks already added by step 1.

Calendar boundaries use Europe/Berlin. Track identity is artist + title; album
identity is artist + album. Album ranking counts individual track scrobbles,
not complete album plays. Case-only differences are combined; ties sort
alphabetically. Fewer than 50 tracks / 20 albums / 5 artists are used if the year
has fewer entries. Empty album names are excluded from the album chart.

The yearly source playlists must be owned by the operator and named exactly
`Great Discoveries YEAR` and `Obsessions YEAR` (case-insensitive). Missing or
ambiguous sources or unresolved Spotify matches stop the workflow with a named
error. Annual charts are private when created; existing same-name owned charts
are synchronized to the ranked selection. **Palace of memory** and **memory lane**
continue to add only missing tracks.

The `new_year` shared-state namespace stores the resolved plan and completed
steps by source year. Re-running an interrupted job resumes the plan without
appending a Blast segment twice. Plans already in progress before repeat support
finish with the original duplicate check. Re-running a completed year is a no-op.
Dry runs don't create playlists, write completion state, or publish rebuilt history.
Cancellation and page-reload reconnection are available in the panel. The separate
Queue 3 `Import prev.` button is removed; the CLI/API import remains available for
compatibility.

```console
just new-year                         # preview the previous year
just new-year --year 2025 --dry-run    # preview a specific completed year
just new-year --apply                 # apply / resume the previous year
just update-scrobble-history --full-rebuild --dry-run
just update-scrobble-history --full-rebuild
```

`POST /commands/new-year?dry_run=true&year=2025` starts the workflow. Poll, list
active jobs, and cancel through `/commands/new-year-jobs` and
`/commands/new-year-jobs/{job_id}[/cancel]`. History-only rebuilds use
`POST /commands/update-scrobble-history?dry_run=false&full_rebuild=true`.

The nightly GitHub Actions workflow selects Recent or Full for Last.fm.
**January 1** also forces a complete Last.fm rebuild, using the Berlin run date.
The retrospective itself is started manually from the New Year's Routines panel
after the year has ended.

A rebuild fetches a fixed API time range, checks pagination totals, backs up the
old export, and replaces it atomically before publishing through library-data.
Its `full_rebuilt_at` marker prevents later incremental refreshes from restoring
obsolete records from the legacy Found Art delta.
