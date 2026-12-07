# Dead Air frontend refactor

The frontend rollout through [PR #140](https://github.com/cyborg-nomade/spotify-manager/pull/140)
is deployed and merged. It delivered 21 PRs for the cockpit and its Genre Reveal
handoff, followed by 16 for Listening Explorer. This record tracks the frontend
release sequence. The completed [Clean Architecture roadmap](REFACTOR_ROADMAP.md)
records the earlier backend work. [Full frontend change history](https://github.com/cyborg-nomade/spotify-manager/compare/e3588d28578a94abe7449f944d8aa4db504395a9...2149cd74c7ce8fabe01881936bd1e0a8e2310684)

## What shipped

| Phase | Delivered work | Release history |
| --- | --- | --- |
| Cockpit baseline and shell | Captured existing browser behavior, then introduced the Dead Air shell, Data Signal Board, single-row navigation, and responsive panels. | [#104](https://github.com/cyborg-nomade/spotify-manager/pull/104), [#105](https://github.com/cyborg-nomade/spotify-manager/pull/105) |
| Cockpit routines | Moved Recovery, annual routines, Found Art, New Kids and Queue 2, Queue 3, New Wine, Slow Listening, Something Old, Requeue, Palace of Memory, and Sauvignon into their modules. Preserved the Genre Reveal entry point. | [Commits for #106–116](https://github.com/cyborg-nomade/spotify-manager/compare/1a6e11deee545241f18c144a44554371c1a93ead...480439b248e48f13fa59c5bed041928e3eebc65a) |
| Cockpit controls and recovery | Moved Last.fm history, library mirrors, The Queue, Discographies, New Release Check, Shared State, and Flush Mode into their modules. Restored job progress and final reports after mobile suspension. | [Commits for #117–124](https://github.com/cyborg-nomade/spotify-manager/compare/480439b248e48f13fa59c5bed041928e3eebc65a...a4c01d6e054ae2a5992fce647508474ab530563c), [mobile recovery #123](https://github.com/cyborg-nomade/spotify-manager/pull/123) |
| Explorer shell and listening views | Applied the shared design and separated URL selection, listening details, Overview, Scrobble Map, Taste over time, Discoveries, Time Capsule, and Sessions. | [Commits for #125–130](https://github.com/cyborg-nomade/spotify-manager/compare/a4c01d6e054ae2a5992fce647508474ab530563c...3e673e19410f994c3437c8dc8d60a4fd1b1fb9ed) |
| Explorer enrichment and playlist views | Separated Tags & genres, Artist map, Album Quilt, Library Bridge and its match dialog, Playlist Preview, and Rediscover. Improved recovery from lookup and paging interruptions. | [Commits for #131–136](https://github.com/cyborg-nomade/spotify-manager/compare/3e673e19410f994c3437c8dc8d60a4fd1b1fb9ed...f596479fc1dea05a84e03c516b199448983d7128) |
| Explorer shared interactions | Improved Spotify export progress and reconnection, archive publication checks, sign-in, and artist suggestions. Added keyboard navigation for artist suggestions and verified outside-tap dismissal in mobile WebKit. | [#137](https://github.com/cyborg-nomade/spotify-manager/pull/137), [#138](https://github.com/cyborg-nomade/spotify-manager/pull/138), [#139](https://github.com/cyborg-nomade/spotify-manager/pull/139), [#140](https://github.com/cyborg-nomade/spotify-manager/pull/140) |

The shared design uses translucent panels, steel trim, compact controls, and
consistent panel headings. On desktop, Library instruments sit below
Discographies in the right column, and both columns share a bottom edge. The
cockpit stacks at phone widths. Terminal controls toggle on touch and support
hover and pinning on desktop. Explorer keeps the current tab in view on its
horizontally scrollable navigation row.

## Where to make changes

| Area | Entry points and ownership |
| --- | --- |
| Shared design | [`design-v1.css`](../spotify_manager/frontend/cockpit-assets/design-v1.css) supplies the common styles. Cockpit layout and Explorer layout live in their own stylesheets. |
| Cockpit | [`index.html`](../spotify_manager/frontend/index.html) owns the shell and connects the [cockpit modules](../spotify_manager/frontend/cockpit-assets). The routine modules own their controls and results. `requests-v1.js` and `session-v1.js` handle requests and sign-in, and `playlist-job-v1.js` shares job progress and recovery behavior. |
| Genre Reveal | [`genre-reveal.html`](../spotify_manager/frontend/genre-reveal.html) owns the standalone browser view. The cockpit opens it with the current tab session, and the server owns saved route progress. |
| Explorer | [`lastfm.html`](../spotify_manager/frontend/lastfm.html) owns the markup and loads [`explorer-v1.js`](../spotify_manager/frontend/lastfm-assets/explorer-v1.js), which coordinates shared filters, navigation, and the [view modules](../spotify_manager/frontend/lastfm-assets). `selection-v1.js` owns the URL and query format. `explorer-session-v1.js`, `archive-status-v1.js`, `artist-filter-v1.js`, and `listening-details-v1.js` own their shared interactions. |
| Web assets and data | [`web.py`](../spotify_manager/web.py) serves the shells and assets. [`web_access.py`](../spotify_manager/domain/web_access.py) lists the exact asset names available before sign-in. Protected data requests use the app password. Mutable Explorer assets revalidate, and the pinned ECharts asset is immutable. |

Keep cross-view wiring in the shell and feature-specific state in its module.
For async changes, verify that leaving a view, changing a selection, or locking
the app keeps a late response from changing the current screen. Keep jobs
explicitly confirmed where confirmation is part of the existing workflow.

## Verification and release

- The final runtime PR passed the browser, typing and architecture, and tests
  and coverage jobs. The closeout rerun passed 108 browser tests and seven
  JavaScript unit tests, covering touch and desktop layout, button fit, job
  reconnection, saved Explorer links, archive recovery, and the artist filter.
  [CI for #140](https://github.com/cyborg-nomade/spotify-manager/actions/runs/47146203415)
- At 320, 768, and 1,440 pixels in Chromium, the closeout walked through the
  cockpit, all 12 Explorer views, and the Genre Reveal entry point with synthetic
  data. It checked the Explorer navigation row, visibility of the active view,
  page overflow, and restoration of the selected view after reload. The 76 web
  and interface tests and the frozen interface comparison also passed.
- The last runtime change was merged as
  [`2149cd7`](https://github.com/cyborg-nomade/spotify-manager/commit/2149cd74c7ce8fabe01881936bd1e0a8e2310684).
  The deployed files and served assets matched the approved commit. The live
  check at 320 pixels verified that a delayed search stayed dismissed and that
  keyboard selection applied a fresh artist filter.
  [Hugging Face revision](https://huggingface.co/spaces/cyborg-nomade/spotify-manager/commit/b28536ecc9ad6f6a8fd17b6000381270f5290178)

To run the checks locally from the repository root, install the locked Python
and browser dependencies, then run the test suite.

```sh
uv sync --locked --dev
npm ci --prefix tests/browser --ignore-scripts --no-audit --no-fund
tests/browser/node_modules/.bin/playwright install chromium
npm --prefix tests/browser test
```

For manual review with synthetic data, start the fixture server and open
`http://127.0.0.1:8019/` for the cockpit or
`http://127.0.0.1:8019/lastfm` for Explorer. The local password is `preview`.

```sh
APP_PASSWORD=preview uv run --locked python -m tests.browser.serve --preview --port 8019
```

The release workflow verifies the reviewed source locally, checks the approved
commit in CI, deploys the approved runtime files to the private Space, verifies
the running revision, and then merges. See [the deployment guide](../DEPLOY.md)
for the Space setup and rollback process.
