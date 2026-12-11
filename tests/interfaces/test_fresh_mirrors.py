"""Verify that consumers share full local Spotify scans without publishing."""

import asyncio
import os
from pathlib import Path
from typing import cast
from unittest.mock import AsyncMock

import pytest

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot
from spotify_manager.interfaces.operations import fresh_mirrors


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
