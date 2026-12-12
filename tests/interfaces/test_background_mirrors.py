"""Verify that cached evidence is served independently of live mirror maintenance."""

import asyncio
import json
from pathlib import Path
from unittest.mock import AsyncMock
from unittest.mock import Mock

import pytest
from spotipy.exceptions import SpotifyException

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.ports.runtime import NoRetry
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.bootstrap import mirror_maintenance
from spotify_manager.bootstrap import new_wine
from spotify_manager.bootstrap.execution import ExecutionRuntime
from spotify_manager.bootstrap.mirror_maintenance import MirrorMaintenance
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot
from spotify_manager.interfaces.operations.fresh_mirrors import MirrorRetryWait


def _saved_row(identity: str, second: int) -> dict[str, object]:
    return {
        "added_at": f"2026-12-11T00:00:{second:02}Z",
        "track": {
            "id": identity,
            "name": identity,
            "artists": [{"name": "Artist"}],
            "album": {"name": "Album"},
        },
    }


def _page(items: list[dict[str, object]], offset: int, total: int) -> dict[str, object]:
    return {
        "items": items,
        "total": total,
        "offset": offset,
        "next": "next" if offset + len(items) < total else None,
    }


def _seed(paths: LibraryAnalysisPaths, ids: list[str]) -> None:
    rows = []
    for identity in ids:
        rows.append(
            {
                "artist": "Artist",
                "album": "Album",
                "track": identity,
                "uri": f"spotify:track:{identity}",
            }
        )
    paths.liked_tracks_total.write_text(json.dumps(rows))
    paths.albums_total.write_text("[]")


@pytest.mark.asyncio
async def test_recent_likes_retry_then_stop_at_known_page(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Retry the same page after Spotify's delay and atomically accept the additions."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    _seed(paths, ["known", "older"])
    client = AsyncMock(spec=SpotifyClient)
    client.current_user_saved_tracks.side_effect = [
        SpotifyException(429, -1, "too many requests", headers={"Retry-After": "117"}),
        _page([_saved_row("new", 40), _saved_row("known", 30)], 0, 4),
        _page([_saved_row("older", 20)], 2, 4),
    ]
    monkeypatch.setattr(ExecutionRuntime, "client", AsyncMock(return_value=client))
    sleep = AsyncMock()
    monkeypatch.setattr(MirrorRetryWait, "sleep", sleep)
    full = AsyncMock()
    monkeypatch.setattr(
        mirror_maintenance, "refresh_live_library_resource_routine", full
    )
    async with ExecutionRuntime() as runtime:
        maintenance = MirrorMaintenance(runtime, paths)
        await maintenance._refresh("tracks", AsyncSignal())
        await maintenance._refresh("tracks", AsyncSignal())
    sleep.assert_awaited_once_with(117)
    assert [
        call.kwargs["offset"]
        for call in client.current_user_saved_tracks.await_args_list
    ] == [0, 0, 2]
    accepted = json.loads(paths.liked_tracks_total.read_text())
    assert [row["track"] for row in accepted] == ["known", "older", "new"]
    assert MirrorRefreshSlot.for_resource(paths, "tracks").recent_likes_checked()
    full.assert_not_awaited()


@pytest.mark.asyncio
async def test_no_overlap_uses_full_refresh_without_accepting_partial_additions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Keep the original copy while the background fallback owns reconciliation."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    _seed(paths, ["known"])
    before = paths.liked_tracks_total.read_bytes()
    client = AsyncMock(spec=SpotifyClient)
    client.current_user_saved_tracks.side_effect = [
        _page([_saved_row(str(number), 40 - number)], number, 500)
        for number in range(4)
    ]
    monkeypatch.setattr(ExecutionRuntime, "client", AsyncMock(return_value=client))
    full = AsyncMock()
    monkeypatch.setattr(
        mirror_maintenance, "refresh_live_library_resource_routine", full
    )
    async with ExecutionRuntime() as runtime:
        await MirrorMaintenance(runtime, paths)._refresh("tracks", AsyncSignal())
    assert client.current_user_saved_tracks.await_count == 4
    full.assert_awaited_once()
    assert full.await_args.args[1] == "tracks"
    assert full.await_args.kwargs["full_rebuild"]
    assert paths.liked_tracks_total.read_bytes() == before


@pytest.mark.asyncio
async def test_wine_cellar_reads_under_active_refresh_and_rejects_an_unlike(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Existing IDs reach live checks immediately even while both mirrors are locked."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    identities = [f"track-{number}" for number in range(18)]
    _seed(paths, identities)
    monkeypatch.setattr(
        new_wine,
        "DEFAULT_ARTIFACT_PATHS",
        {"tracks": paths.liked_tracks_total, "albums": paths.albums_total},
    )
    client = AsyncMock(spec=SpotifyClient)
    client.current_user_saved_tracks_contains.side_effect = [
        [True] * 10,
        [True] * 7 + [False],
    ]
    maintenance = Mock(spec=MirrorMaintenance)
    access = new_wine.CachedWineCellarAccess(
        client,
        NoRetry(),
        Mock(),
        tmp_path / "log.jsonl",
        paths.liked_tracks_total,
        paths.albums_total,
        Mock(),
        maintenance=maintenance,
    )
    async with (
        MirrorRefreshSlot.for_resource(paths, "tracks"),
        MirrorRefreshSlot.for_resource(paths, "albums"),
    ):
        inventory = await asyncio.wait_for(access.inventory(), timeout=1)
        assert await access.counts("Artist", inventory) == (17, 0, False)
    maintenance.request.assert_called_once_with(("tracks", "albums"))
    assert client.current_user_saved_tracks_contains.await_count == 2
