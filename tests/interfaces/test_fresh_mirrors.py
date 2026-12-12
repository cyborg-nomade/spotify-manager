"""Verify that consumers share full local Spotify scans without publishing."""

import asyncio
import os
from pathlib import Path
from types import SimpleNamespace
from typing import cast
from unittest.mock import AsyncMock
from unittest.mock import Mock

import pytest

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.library_analysis_values import scoped_paths
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.domain.library_analysis_values import ResourceName
from spotify_manager.infrastructure import mirror_refresh_slot
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot
from spotify_manager.interfaces.operations import fresh_mirrors
from tests.support.spotify_mirrors import seed_completed_mirrors


@pytest.mark.asyncio
async def test_missing_and_expired_mirrors_share_one_full_scan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Existing fallback bytes require a live scan before they count as fresh."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    paths.albums_total.write_text("[]")
    client = cast(SpotifyClient, object())
    refresh = AsyncMock()
    monkeypatch.setattr(fresh_mirrors, "refresh_live_library_resource_routine", refresh)
    await asyncio.gather(
        fresh_mirrors.ensure_fresh_mirrors(client, ("albums",), paths),
        fresh_mirrors.ensure_fresh_mirrors(client, ("albums",), paths),
    )
    assert refresh.await_count == 1
    assert refresh.call_args.kwargs["full_rebuild"] is True
    marker = paths.checkpoint.parent / "albums" / "full-refresh"
    os.utime(marker, (0, 0))
    await fresh_mirrors.ensure_fresh_mirrors(client, ("albums",), paths)
    assert refresh.await_count == 2
    os.utime(paths.albums_total, (0, 0))
    await fresh_mirrors.ensure_fresh_mirrors(client, ("albums",), paths)
    assert refresh.await_count == 3


@pytest.mark.parametrize(
    ("resource", "age_seconds", "expected_refreshes"),
    [
        ("tracks", 24 * 3600 - 1, 0),
        ("tracks", 24 * 3600, 1),
        ("albums", 6 * 3600 - 1, 0),
        ("albums", 6 * 3600, 1),
        ("artists", 6 * 3600 - 1, 0),
        ("artists", 6 * 3600, 1),
    ],
)
async def test_cached_collections_expire_at_their_resource_window(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    resource: ResourceName,
    age_seconds: int,
    expected_refreshes: int,
) -> None:
    """Reuse completed copies until the configured window for each resource."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    seed_completed_mirrors(paths, (resource,))
    marker = scoped_paths(paths, resource).checkpoint.parent / "full-refresh"
    now = marker.stat().st_mtime + age_seconds
    monkeypatch.setattr(
        mirror_refresh_slot, "time", SimpleNamespace(time=Mock(return_value=now))
    )
    refresh = AsyncMock()
    monkeypatch.setattr(fresh_mirrors, "refresh_live_library_resource_routine", refresh)
    await fresh_mirrors.ensure_fresh_mirrors(
        cast(SpotifyClient, object()), (resource,), paths
    )
    assert refresh.await_count == expected_refreshes


@pytest.mark.asyncio
async def test_failed_scan_does_not_make_working_copy_fresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A retryable failure leaves the old bytes and allows a later fresh scan."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    paths.albums_total.write_text("[]")
    refresh = AsyncMock(side_effect=LibrarySyncError("Spotify unavailable"))
    monkeypatch.setattr(fresh_mirrors, "refresh_live_library_resource_routine", refresh)
    with pytest.raises(LibrarySyncError, match="Spotify unavailable"):
        await fresh_mirrors.ensure_fresh_mirrors(
            cast(SpotifyClient, object()), ("albums",), paths
        )
    assert not MirrorRefreshSlot.for_resource(paths, "albums").fresh()
    assert paths.albums_total.read_text() == "[]"
