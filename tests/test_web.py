"""Tests for deployment-only web pages and Genre Reveal state."""

from collections.abc import Iterator
from datetime import UTC
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from spotipy.exceptions import SpotifyException

from spotify_manager import api
from spotify_manager import web
from spotify_manager._auth import OPEN_PATHS
from spotify_manager.domain.web_access import COCKPIT_ASSETS
from spotify_manager.routines import genre_reveal


@pytest.fixture
def client(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> Iterator[TestClient]:
    monkeypatch.setattr(
        web,
        "GENRE_REVEAL_STATE_PATH",
        tmp_path / "genre_reveal_state.json",
    )
    monkeypatch.setattr(
        web,
        "GENRE_REVEAL_LOG_PATH",
        tmp_path / "genre_reveal_log.jsonl",
    )
    web.app.dependency_overrides[api.get_client] = lambda: object()
    try:
        with TestClient(web.app) as http:
            yield http
    finally:
        web.app.dependency_overrides.pop(api.get_client, None)


def test_genre_reveal_shell_is_open_but_state_api_is_protected() -> None:
    assert "/genre-reveal" in OPEN_PATHS
    assert "/genre-reveal/" in OPEN_PATHS
    assert "/genre-reveal/state" not in OPEN_PATHS


def test_cockpit_only_allows_named_assets_and_revalidates_its_cache(
    client: TestClient,
) -> None:
    shell = client.get("/")
    assert shell.headers["cache-control"] == "no-cache"
    assert 'href="/cockpit/assets/shell-v1.css"' in shell.text
    for filename in COCKPIT_ASSETS:
        path = f"/cockpit/assets/{filename}"
        assert path in OPEN_PATHS
        response = client.get(path, headers={"If-None-Match": '"obsolete-asset"'})
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-cache"
        assert response.headers["etag"] != '"obsolete-asset"'
    assert "/cockpit/assets/index.html" not in OPEN_PATHS
    assert "/state/summary" not in OPEN_PATHS
    assert client.get("/cockpit/assets/index.html").status_code == 404


def test_listening_shell_and_exact_assets_are_open_but_analytics_are_protected(
    client: TestClient,
) -> None:
    """Keep navigation loadable without exposing data or arbitrary static files."""
    assert "/lastfm" in OPEN_PATHS and "/lastfm/" in OPEN_PATHS
    assert "/lastfm/assets/explorer-v1.js" in OPEN_PATHS
    assert "/lastfm/analytics/status" not in OPEN_PATHS
    assert "/lastfm/analytics/overview" not in OPEN_PATHS
    shell = client.get("/lastfm")
    assert shell.status_code == 200
    design = 'href="/cockpit/assets/design-v1.css"'
    assert design in shell.text and design in client.get("/").text
    assert client.get("/lastfm/").status_code == 200
    assert 'href="/lastfm"' in client.get("/").text
    script = client.get("/lastfm/assets/explorer-v1.js")
    assert script.status_code == 200 and "loadSelection" in script.text
    archive_status = client.get("/lastfm/assets/archive-status-v1.js")
    assert archive_status.status_code == 200 and "ArchiveStatus" in archive_status.text
    session = client.get("/lastfm/assets/explorer-session-v1.js")
    assert session.status_code == 200 and "ExplorerSession" in session.text
    selection = client.get("/lastfm/assets/selection-v1.js")
    assert selection.status_code == 200 and "persistSelection" in selection.text
    details = client.get("/lastfm/assets/listening-details-v1.js")
    assert details.status_code == 200 and "ListeningDetails" in details.text
    overview = client.get("/lastfm/assets/overview-v1.js")
    assert overview.status_code == 200 and "renderCalendar" in overview.text
    taste = client.get("/lastfm/assets/taste-v1.js")
    assert taste.status_code == 200 and "renderEvolution" in taste.text
    discoveries = client.get("/lastfm/assets/discoveries-v1.js")
    assert discoveries.status_code == 200 and "exportCohorts" in discoveries.text
    capsule = client.get("/lastfm/assets/time-capsule-v1.js")
    assert capsule.status_code == 200 and "TimeCapsule" in capsule.text
    sessions = client.get("/lastfm/assets/sessions-view-v1.js")
    assert sessions.status_code == 200 and "ListeningSessions" in sessions.text
    tag_atlas = client.get("/lastfm/assets/tag-atlas-v1.js")
    assert tag_atlas.status_code == 200 and "TagAtlas" in tag_atlas.text
    artist_map = client.get("/lastfm/assets/artist-map-v1.js")
    assert artist_map.status_code == 200 and "ArtistMap" in artist_map.text
    artist_filter = client.get("/lastfm/assets/artist-filter-v1.js")
    assert artist_filter.status_code == 200 and "ArtistFilter" in artist_filter.text
    album_quilt = client.get("/lastfm/assets/album-quilt-v1.js")
    assert album_quilt.status_code == 200 and "AlbumQuilt" in album_quilt.text
    library_bridge = client.get("/lastfm/assets/library-bridge-v1.js")
    assert library_bridge.status_code == 200 and "LibraryBridge" in library_bridge.text
    library_review = client.get("/lastfm/assets/library-review-v1.js")
    assert library_review.status_code == 200 and "LibraryReview" in library_review.text
    playlist_view = client.get("/lastfm/assets/playlist-view-v1.js")
    assert playlist_view.status_code == 200 and "PlaylistPreview" in playlist_view.text
    rediscover = client.get("/lastfm/assets/rediscovery-view-v1.js")
    assert rediscover.status_code == 200 and "Rediscover" in rediscover.text
    scrobble_map = client.get("/lastfm/assets/scrobble-map-v1.js")
    assert scrobble_map.status_code == 200 and "scopeForCell" in scrobble_map.text
    eras = client.get("/lastfm/assets/eras-v1.js")
    assert eras.status_code == 200 and "groupedEraOrder" in eras.text
    assert client.get("/lastfm/assets/echarts-6.0.0.min.js").status_code == 200
    assert client.get("/lastfm/assets/not-an-asset.json").status_code == 404


@pytest.mark.parametrize(
    "path,policy",
    [
        ("/lastfm", "no-cache"),
        ("/lastfm/", "no-cache"),
        ("/cockpit/assets/design-v1.css", "no-cache"),
        ("/lastfm/assets/explorer-v1.js?v=2", "no-cache"),
        ("/lastfm/assets/archive-status-v1.js", "no-cache"),
        ("/lastfm/assets/explorer-session-v1.js", "no-cache"),
        ("/lastfm/assets/selection-v1.js", "no-cache"),
        ("/lastfm/assets/listening-details-v1.js", "no-cache"),
        ("/lastfm/assets/overview-v1.js", "no-cache"),
        ("/lastfm/assets/taste-v1.js", "no-cache"),
        ("/lastfm/assets/discoveries-v1.js", "no-cache"),
        ("/lastfm/assets/time-capsule-v1.js", "no-cache"),
        ("/lastfm/assets/sessions-view-v1.js", "no-cache"),
        ("/lastfm/assets/tag-atlas-v1.js", "no-cache"),
        ("/lastfm/assets/artist-map-v1.js", "no-cache"),
        ("/lastfm/assets/artist-filter-v1.js", "no-cache"),
        ("/lastfm/assets/lookup-status-v1.js", "no-cache"),
        ("/lastfm/assets/album-quilt-v1.js", "no-cache"),
        ("/lastfm/assets/library-bridge-v1.js", "no-cache"),
        ("/lastfm/assets/library-review-v1.js", "no-cache"),
        ("/lastfm/assets/playlist-view-v1.js", "no-cache"),
        ("/lastfm/assets/rediscovery-view-v1.js", "no-cache"),
        ("/lastfm/assets/scrobble-map-v1.js", "no-cache"),
        ("/lastfm/assets/charts-v1.js?v=2", "no-cache"),
        ("/lastfm/assets/tables-v1.js?v=2", "no-cache"),
        ("/lastfm/assets/eras-v1.js?v=2", "no-cache"),
        ("/lastfm/assets/explorer-v1.css?v=2", "no-cache"),
        ("/lastfm/assets/echarts-6.0.0.min.js", "public, max-age=31536000, immutable"),
    ],
)
def test_listening_shell_and_assets_have_explicit_cache_policies(
    client: TestClient, path: str, policy: str
) -> None:
    response = client.get(path)
    assert response.status_code == 200
    assert response.headers["cache-control"] == policy


def test_new_wine_web_labels_jump_to_later_liked_track(client: TestClient) -> None:
    response = client.get("/cockpit/assets/new-wine-v1.js")

    assert response.status_code == 200
    assert 'item.advance_reason === "next_liked_track"' in response.text
    assert 'action += " · next liked"' in response.text
    assert "choice.terminal_release" in response.text
    assert '["finish", "Finish", "danger"]' in response.text
    assert "item.continuation_release" in response.text
    assert "item.continuation_track" in response.text
    assert "no_discovery: noDiscovery.checked" in response.text
    assert "job.new_wine_refill" in response.text
    assert "esc(cellar.before)" in response.text
    assert "esc(cellar.after)" in response.text
    assert "cellar.removed_from_cellar" in response.text
    assert "Boolean(job.no_discovery)" in response.text


def test_new_kids_web_results_show_composer_works_progress(
    client: TestClient,
) -> None:
    response = client.get("/cockpit/assets/album-discovery-v1.js")

    assert response.status_code == 200
    assert "item.composer_playlist" in response.text
    assert "item.composer_limit || 40" in response.text


def test_new_year_panel_replaces_queue_3_previous_year_button(
    client: TestClient,
) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert 'data-action="startQueue3AnnualImport"' not in response.text
    assert 'data-action="startNewYear"' in response.text
    assert 'id="newYearDryRun" checked' in response.text
    assert response.text.index('id="serverFilesCard"') < response.text.index(
        'id="newYearCard"'
    )
    paths = web.app.openapi()["paths"]
    assert "post" in paths["/commands/import-queue-3-previous-year"]
    script = client.get("/cockpit/assets/queue-3-v1.js")
    assert script.status_code == 200
    assert "job.queue_3_annual_only" in script.text


def test_blast_and_daily_controls_support_cancellation_and_release_restore(
    client: TestClient,
) -> None:
    response = client.get("/")

    assert 'data-action="cancelBlast"' in response.text
    assert 'data-action="startBlastArtists"' in response.text
    assert 'data-action="cancelBlastArtists"' in response.text
    assert 'data-action="cancelDailyMindRadio"' in response.text
    assert 'id="blastDryRun" checked' in response.text
    assert 'id="blastArtistsDryRun" checked' in response.text
    assert 'class="blast-artist-row"' in response.text
    assert 'id="dailyMindRadioDryRun" checked' in response.text
    assert 'id="blastArtistsProgress"' in response.text
    assert 'from "/cockpit/assets/recovery-v1.js"' in response.text


def test_cockpit_exposes_shared_state_controls(client: TestClient) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert 'id="sharedStateCard"' in response.text
    assert 'data-action="openSharedState"' in response.text
    assert 'data-action="exportSharedState"' in response.text
    assert 'id="stateDialog"' in response.text
    assert 'id="stateNamespaceSelect"' in response.text
    assert 'data-action="saveSharedState"' in response.text
    assert 'data-action="stateEditorMode"' in response.text
    assert 'id="stateGuidedEditor"' in response.text
    assert 'from "/cockpit/assets/shared-state-v1.js"' in response.text
    assert "resetSharedStateEditor();" in response.text


def test_cockpit_loads_the_flush_mode_panel(client: TestClient) -> None:
    """Keep the policy controls and dedicated asset available through the shell.

    Args:
        client: The configured web test client.
    """
    response = client.get("/")

    assert 'id="flushModeCard"' in response.text
    assert 'from "/cockpit/assets/flush-mode-v1.js"' in response.text
    assert "startFlushMode();" in response.text
    assert "resetFlushMode();" in response.text


def test_discography_card_can_map_a_random_memory_lane_artist(
    client: TestClient,
) -> None:
    response = client.get("/cockpit/assets/discographies-v1.js")

    assert response.status_code == 200
    assert 'case "artist":' in response.text
    assert "choice.artist_candidates || []" in response.text
    assert "from Last.fm to Spotify" in response.text
    assert 'data-action="discographyChoice"' in response.text


def test_genre_reveal_page_preserves_route_and_server_sync(client: TestClient) -> None:
    response = client.get("/genre-reveal")

    assert response.status_code == 200
    assert "Every Noise — nearest-neighbour route" in response.text
    assert "through 6,132 genres" in response.text
    assert 'const STATE_URL = "/genre-reveal/state"' in response.text
    assert 'const RUN_URL = "/genre-reveal/run-next"' in response.text
    assert 'id="runNext"' in response.text
    assert "everynoise-nearest-neighbour-completed-v1" in response.text
    assert "everynoise-nearest-neighbour-completed-updated-v1" in response.text
    assert "everynoise-nearest-neighbour-completed-backups-v1" in response.text
    assert "cachedUpdatedAt > serverUpdatedAt" in response.text


def test_genre_reveal_state_api_round_trip(client: TestClient) -> None:
    empty = client.get("/genre-reveal/state")
    saved = client.put(
        "/genre-reveal/state",
        json={
            "completed": ["ambient", "jazz", "ambient"],
            "hide_done": True,
        },
    )
    loaded = client.get("/genre-reveal/state")

    assert empty.status_code == 200
    assert empty.json()["completed"] == []
    assert empty.json()["updated_at"] is None
    assert saved.status_code == 200
    assert saved.json()["completed"] == ["ambient", "jazz"]
    assert saved.json()["hide_done"] is True
    assert saved.json()["updated_at"] is not None
    assert loaded.json() == saved.json()


def test_genre_reveal_source_preview(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    preview = genre_reveal.GenreRevealSourcePreview(
        slug="kerkkoor",
        name="kerkkoor",
        every_noise_url="https://everynoise.com/engenremap-kerkkoor.html",
        source_playlist_id="source",
        source_playlist_uri="spotify:playlist:source",
        source_playlist_url="https://open.spotify.com/playlist/source",
    )
    monkeypatch.setattr(
        web.genre_reveal,
        "async_discover_genre_source",
        AsyncMock(side_effect=lambda slug, name: preview),
    )

    response = client.get(
        "/genre-reveal/source",
        params={"slug": "kerkkoor", "name": "kerkkoor"},
    )

    assert response.status_code == 200
    assert response.json()["source_playlist_id"] == "source"


@pytest.mark.parametrize(
    ("method", "target"),
    [
        ("get", "load_genre_reveal_state"),
        ("put", "async_save_genre_reveal_state"),
    ],
)
def test_genre_reveal_state_errors_are_reported(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    method: str,
    target: str,
) -> None:
    def fail(*_args: object, **_kwargs: object) -> None:
        raise genre_reveal.GenreRevealStateError("state unavailable")

    monkeypatch.setattr(web.genre_reveal, target, fail)
    if method == "get":
        response = client.get("/genre-reveal/state")
    else:
        response = client.put(
            "/genre-reveal/state",
            json={"completed": [], "hide_done": False},
        )

    assert response.status_code == 500
    assert response.json()["detail"] == "state unavailable"


def test_genre_reveal_source_error_is_reported(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def fail(*_args: object, **_kwargs: object) -> None:
        raise genre_reveal.GenreRevealSourceError("source unavailable")

    monkeypatch.setattr(
        web.genre_reveal, "async_discover_genre_source", AsyncMock(side_effect=fail)
    )

    response = client.get(
        "/genre-reveal/source",
        params={"slug": "genre", "name": "Genre"},
    )

    assert response.status_code == 502
    assert response.json()["detail"] == "source unavailable"


def test_genre_reveal_run_marks_state_only_after_spotify_succeeds(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        web,
        "Settings",
        lambda: SimpleNamespace(genre_reveal_playlist="destination"),
    )
    monkeypatch.setattr(
        web.genre_reveal,
        "async_process_next_genre",
        AsyncMock(
            side_effect=lambda client, slug, name, destination_playlist_id, log_path: (
                genre_reveal.GenreRevealRunResult(
                    slug=slug,
                    name=name,
                    every_noise_url=("https://everynoise.com/engenremap-kerkkoor.html"),
                    source_playlist_id="source",
                    source_playlist_uri="spotify:playlist:source",
                    source_playlist_url="https://open.spotify.com/playlist/source",
                    destination_playlist_id=destination_playlist_id,
                    source_track_uris=["spotify:track:0000000000000000000000"],
                    added_track_uris=["spotify:track:0000000000000000000000"],
                    already_present_track_uris=[],
                    completed_at=datetime.now(UTC),
                )
            )
        ),
    )

    response = client.post(
        "/genre-reveal/run-next",
        json={"slug": "kerkkoor", "name": "kerkkoor"},
    )
    state = client.get("/genre-reveal/state")

    assert response.status_code == 200
    assert response.json()["added_track_uris"] == [
        "spotify:track:0000000000000000000000"
    ]
    assert state.json()["completed"] == ["kerkkoor"]


def test_genre_reveal_failure_leaves_state_incomplete(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        web,
        "Settings",
        lambda: SimpleNamespace(genre_reveal_playlist="destination"),
    )

    def fail(*args: object, **kwargs: object) -> None:
        raise genre_reveal.GenreRevealSourceError("Spotify embed unavailable")

    monkeypatch.setattr(
        web.genre_reveal, "async_process_next_genre", AsyncMock(side_effect=fail)
    )

    response = client.post(
        "/genre-reveal/run-next",
        json={"slug": "kerkkoor", "name": "kerkkoor"},
    )
    state = client.get("/genre-reveal/state")

    assert response.status_code == 502
    assert state.json()["completed"] == []


def test_genre_reveal_rate_limit_returns_promptly_and_releases_lock(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        web,
        "Settings",
        lambda: SimpleNamespace(genre_reveal_playlist="destination"),
    )

    def rate_limit(*args: object, **kwargs: object) -> None:
        raise SpotifyException(
            429,
            -1,
            "rate limited",
            headers={"Retry-After": "120"},
        )

    monkeypatch.setattr(
        web.genre_reveal, "async_process_next_genre", AsyncMock(side_effect=rate_limit)
    )

    response = client.post(
        "/genre-reveal/run-next",
        json={"slug": "kerkkoor", "name": "kerkkoor"},
    )

    assert response.status_code == 429
    assert "after trying all configured credentials" in response.json()["detail"]
    assert "in 2 minutes" in response.json()["detail"]
    assert web._genre_reveal_run_lock.locked() is False


def test_genre_reveal_rejects_concurrent_and_completed_runs(
    client: TestClient,
) -> None:
    assert web._genre_reveal_run_lock.acquire(blocking=False)
    try:
        busy = client.post(
            "/genre-reveal/run-next",
            json={"slug": "genre", "name": "Genre"},
        )
    finally:
        web._genre_reveal_run_lock.release()

    client.put(
        "/genre-reveal/state",
        json={"completed": ["genre"], "hide_done": False},
    )
    completed = client.post(
        "/genre-reveal/run-next",
        json={"slug": "genre", "name": "Genre"},
    )

    assert busy.status_code == 409
    assert "already running" in busy.json()["detail"]
    assert completed.status_code == 409
    assert "already completed" in completed.json()["detail"]
    assert web._genre_reveal_run_lock.locked() is False


@pytest.mark.parametrize(
    ("error", "expected_status"),
    [
        (genre_reveal.GenreRevealConfigError("missing setting"), 500),
        (genre_reveal.GenreRevealStateError("state failed"), 500),
        (genre_reveal.GenreRevealLogError("log failed"), 500),
        (SpotifyException(400, -1, "bad request"), 400),
        (SpotifyException(403, -1, "forbidden"), 403),
        (SpotifyException(500, -1, "server failed"), 502),
    ],
)
def test_genre_reveal_run_translates_operational_errors(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
    error: Exception,
    expected_status: int,
) -> None:
    monkeypatch.setattr(
        web,
        "Settings",
        lambda: SimpleNamespace(genre_reveal_playlist="destination"),
    )

    def fail(*_args: object, **_kwargs: object) -> None:
        raise error

    monkeypatch.setattr(
        web.genre_reveal, "async_process_next_genre", AsyncMock(side_effect=fail)
    )

    response = client.post(
        "/genre-reveal/run-next",
        json={"slug": "genre", "name": "Genre"},
    )

    assert response.status_code == expected_status
    assert web._genre_reveal_run_lock.locked() is False


def test_favicon_and_server_entrypoint(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[object, str, int]] = []
    monkeypatch.setattr(
        "uvicorn.run",
        lambda app, host, port: calls.append((app, host, port)),
    )

    assert client.get("/favicon.ico").status_code == 204
    web.serve("127.0.0.1", 9000)
    assert calls == [(web.app, "127.0.0.1", 9000)]


def test_main_page_places_playlist_routines_in_expected_order(
    client: TestClient,
) -> None:
    response = client.get("/")

    server_files_position = response.text.index('id="serverFilesCard"')
    library_mirrors_position = response.text.index('id="libraryMirrorsCard"')
    blast_position = response.text.index('id="blastCard"')
    daily_position = response.text.index('id="dailyMindRadioCard"')
    found_art_position = response.text.index('id="foundArtCard"')
    release_check_position = response.text.index('id="releaseCheckCard"')
    discography_position = response.text.index('id="discographyCard"')
    new_kids_position = response.text.index('id="newKidsCard"')
    queue_position = response.text.index('id="queueCard"')
    queue_2_position = response.text.index('id="queue2Card"')
    new_wine_position = response.text.index('id="newWineCard"')
    slow_listening_position = response.text.index('id="slowListeningCard"')
    something_old_position = response.text.index('id="somethingOldCard"')
    sauvignon_position = response.text.index('id="sauvignonCard"')
    requeue_position = response.text.index('id="requeueForADreamCard"')
    palace_position = response.text.index('id="palaceOfMemoryCard"')
    scrobble_history_position = response.text.index('id="scrobbleHistoryCard"')
    genre_position = response.text.index('id="genreRevealCard"')
    artist_position = response.text.index("<!-- Artist stats -->")

    assert (
        server_files_position
        < library_mirrors_position
        < scrobble_history_position
        < blast_position
        < daily_position
        < found_art_position
        < genre_position
        < new_kids_position
        < new_wine_position
        < queue_position
        < queue_2_position
        < slow_listening_position
        < something_old_position
        < sauvignon_position
        < requeue_position
        < palace_position
        < release_check_position
        < discography_position
        < artist_position
    )
    assert "lastfmstats-man-et-arms.json" in response.text
    assert 'id="foundArtCount"' in response.text
    assert 'value="20"' in response.text
    assert 'data-action="startFoundArt"' in response.text
    assert 'from "/cockpit/assets/discovery-v1.js"' in response.text
    assert "foundArtJob.restore();" in response.text
    assert 'id="releaseCheckDryRun" checked' in response.text
    assert 'data-action="startReleaseCheck"' in response.text
    assert 'from "/cockpit/assets/release-check-v1.js"' in response.text
    assert "await reconcileReleaseCheckState();" in response.text
    assert "releaseCheckJob.restore();" in response.text
    assert 'id="discographyDryRun" checked' in response.text
    assert 'data-action="startDiscography"' in response.text
    assert 'from "/cockpit/assets/discographies-v1.js"' in response.text
    assert "discographyJob.restore();" in response.text
    assert 'id="newKidsDryRun" checked' in response.text
    assert 'data-action="startNewKids"' in response.text
    assert 'from "/cockpit/assets/album-discovery-v1.js"' in response.text
    assert "newKidsJob.restore();" in response.text
    assert 'id="queueDryRun" checked' in response.text
    assert 'id="queueCount"' in response.text
    assert 'id="queueMaximum"' in response.text
    assert 'data-action="startQueueFill"' in response.text
    assert 'data-action="startQueueFlush"' in response.text
    assert 'from "/cockpit/assets/queue-v1.js"' in response.text
    assert "queueJob.restore();" in response.text
    assert 'id="queue2DryRun" checked' in response.text
    assert 'data-action="startQueue2"' in response.text
    assert "queue2Job.restore();" in response.text
    assert 'id="newWineDryRun" checked' in response.text
    assert 'id="newWineNoDiscovery"' in response.text
    assert 'id="refreshCache"' not in response.text
    assert 'q.set("refresh_cache"' not in response.text
    assert 'data-action="startNewWine"' in response.text
    assert 'from "/cockpit/assets/new-wine-v1.js"' in response.text
    assert "newWineJob.restore();" in response.text
    assert 'id="slowListeningDryRun" checked' in response.text
    assert 'data-action="startSlowListening"' in response.text
    assert 'from "/cockpit/assets/slow-listening-v1.js"' in response.text
    assert "slowListeningJob.restore();" in response.text
    assert 'id="somethingOldDryRun" checked' in response.text
    assert 'data-action="startSomethingOld"' in response.text
    assert 'from "/cockpit/assets/something-old-v1.js"' in response.text
    assert "somethingOldJob.restore();" in response.text
    assert 'id="sauvignonDryRun" checked' in response.text
    assert 'data-action="startSauvignon"' in response.text
    assert 'data-action="cancelSauvignon"' in response.text
    assert 'from "/cockpit/assets/sauvignon-v1.js"' in response.text
    assert "sauvignonJob.restore();" in response.text
    assert 'id="requeueForADreamDryRun" checked' in response.text
    assert 'data-action="startRequeueForADream"' in response.text
    assert 'data-action="cancelRequeueForADream"' in response.text
    assert 'from "/cockpit/assets/requeue-v1.js"' in response.text
    assert "requeueJob.restore();" in response.text
    assert 'id="palaceOfMemoryDryRun" checked' in response.text
    assert 'id="palaceAlphabeticalStart"' in response.text
    assert 'id="palaceAlphabeticalCursor"' in response.text
    assert 'data-action="startPalaceOfMemory"' in response.text
    assert 'data-action="setPalaceOfMemoryCursor"' in response.text
    assert 'data-action="cancelPalaceOfMemory"' in response.text
    assert 'from "/cockpit/assets/palace-v1.js"' in response.text
    assert "palaceJob.restore();" in response.text
    assert "scrobbleHistoryDryRun" not in response.text
    assert 'aria-label="Last.fm history refresh mode"' in response.text
    assert 'data-resource="history" data-mirror-mode="incremental"' in response.text
    assert 'data-resource="history" data-mirror-mode="full"' in response.text
    assert 'data-action="startScrobbleHistory"' in response.text
    assert 'data-action="cancelScrobbleHistory"' in response.text
    assert 'from "/cockpit/assets/scrobble-history-v1.js"' in response.text
    assert "scrobbleHistoryJob.restore();" in response.text
    assert 'data-action="openGenreReveal"' in response.text
    assert 'data-mode="mirror-albums"' in response.text
    assert 'data-mode="mirror-tracks"' in response.text
    assert 'data-mode="mirror-artists"' in response.text
    assert 'data-resource="artists" data-mirror-mode="incremental"' in response.text
    assert 'data-resource="artists" data-mirror-mode="full"' in response.text
    assert 'data-mirror-mode="incremental"' in response.text
    assert 'data-mirror-mode="full"' in response.text
    assert 'from "/cockpit/assets/library-mirrors-v1.js"' in response.text
    assert "restoreLibraryMirrorJobs();" in response.text
    assert "loadServerFilesStatus();" in response.text


def test_main_page_hides_legacy_library_and_command_cards(
    client: TestClient,
) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert "<h2>Library</h2>" not in response.text
    assert "<h2>Library analyses</h2>" not in response.text
    assert "<summary>Commands</summary>" not in response.text
    assert 'data-action="countArtists"' not in response.text
    assert 'data-action="refreshLibrary"' not in response.text
    assert 'data-action="analysis" data-mode="async"' not in response.text
    assert 'data-action="analysis" data-mode="sync"' not in response.text
    assert 'data-action="analysis" data-mode="mirror-albums"' in response.text
    assert 'data-action="analysis" data-mode="mirror-tracks"' in response.text
    assert 'data-action="analysis" data-mode="mirror-artists"' in response.text
    assert '<button class="ghost" data-action="cmd"' not in response.text


def test_main_page_preserves_the_signal_board_and_routine_controls(
    client: TestClient,
) -> None:
    response = client.get("/")

    assert response.status_code == 200
    assert '<main class="cockpit-grid" id="cockpitMain"' in response.text
    assert 'class="card system-card" id="serverFilesCard"' in response.text
    assert 'id="libraryMirrorsCard" aria-label="Live library mirrors"' in (
        response.text
    )
    assert 'id="scrobbleHistoryCard" aria-label="Last.fm scrobble history"' in (
        response.text
    )
    assert 'id="libraryMirrorFilesStatus"' in response.text
    assert 'id="scrobbleHistoryFileStatus"' in response.text
    assert 'id="serverFilesSummary"' in response.text
    assert 'aria-current="page">Cockpit' in response.text
    assert "<h2>Data signal board</h2>" in response.text
    assert 'data-server-file-date="albums_total_new.json"' in response.text
    assert 'data-server-file-date="liked_tracks_total.json"' in response.text
    assert 'data-server-file-date="artists_total.json"' in response.text
    assert 'data-server-file-date="lastfmstats-man-et-arms.json"' in response.text
    assert 'class="macro-module recovery-module"' in response.text
    assert 'class="macro-module discovery-module"' in response.text
    assert 'class="macro-module listening-module"' in response.text
    assert 'class="macro-module albums-module"' in response.text
    assert 'class="macro-module lookup-module"' in response.text
    assert 'class="card independent-module" id="releaseCheckCard"' in response.text
    assert 'class="card independent-module" id="discographyCard"' in response.text
    assert "function enhanceControlPanels()" in response.text
    assert "function createTerminalTrigger(scope)" in response.text
    assert (
        "commandRow.appendChild(terminal);\n        commandRow.appendChild(command);"
    ) in response.text
    assert (
        "command.insertBefore(\n"
        "            terminal,\n"
        '            command.querySelector(".analysis-actions")'
    ) in response.text
    assert 'settings.id = "palaceSettings"' in response.text
    assert 'settingsTrigger.className = "settings-trigger"' in response.text
    assert ">Check</button>" in response.text
    assert "trigger.innerHTML = '<span aria-hidden=\"true\">&gt;_</span>';" in (
        response.text
    )
    assert 'id="artistStatsCard"' in response.text
    assert 'id="albumEvaluationCard"' in response.text
    assert 'id="trackScrobbleCard"' in response.text
    assert 'id="artistReference"' in response.text
    assert 'id="albumReference"' in response.text
    assert 'id="trackReference"' in response.text
    assert 'id="artistName"' not in response.text
    assert 'id="artistId"' not in response.text
    assert 'id="albumName"' not in response.text
    assert 'id="albumArtist"' not in response.text
    assert 'id="albumId"' not in response.text
    assert 'q.set("reference", reference)' in response.text
    assert 'api("/tracks/scrobbles?" + q.toString())' in response.text
    assert "actions.trackScrobble" in response.text
