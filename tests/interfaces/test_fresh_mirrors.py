"""Verify that background album refreshes share local completion markers."""

import asyncio
import os
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.bootstrap import mirror_maintenance
from spotify_manager.bootstrap.execution import ExecutionRuntime
from spotify_manager.bootstrap.mirror_maintenance import MirrorMaintenance
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot


@pytest.mark.asyncio
async def test_missing_and_expired_mirrors_share_one_full_scan(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Existing fallback bytes require a live scan before they count as fresh."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    paths.albums_total.write_text("[]")
    monkeypatch.setattr(ExecutionRuntime, "client", AsyncMock())
    refresh = AsyncMock()
    monkeypatch.setattr(
        mirror_maintenance, "refresh_live_library_resource_routine", refresh
    )
    async with ExecutionRuntime() as runtime:
        maintenance = MirrorMaintenance(runtime, paths)
        await asyncio.gather(
            maintenance._refresh("albums", AsyncSignal()),
            maintenance._refresh("albums", AsyncSignal()),
        )
        assert refresh.await_count == 1
        assert refresh.call_args.kwargs["full_rebuild"] is True
        marker = paths.checkpoint.parent / "albums" / "full-refresh"
        os.utime(marker, (0, 0))
        await maintenance._refresh("albums", AsyncSignal())
        assert refresh.await_count == 2
        os.utime(paths.albums_total, (0, 0))
        await maintenance._refresh("albums", AsyncSignal())
    assert refresh.await_count == 3


@pytest.mark.asyncio
async def test_failed_scan_does_not_make_working_copy_fresh(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A retryable failure leaves the old bytes and allows a later fresh scan."""
    paths = LibraryAnalysisPaths.for_files_dir(tmp_path, "mirrors")
    paths.albums_total.write_text("[]")
    monkeypatch.setattr(ExecutionRuntime, "client", AsyncMock())
    refresh = AsyncMock(side_effect=LibrarySyncError("Spotify unavailable"))
    monkeypatch.setattr(
        mirror_maintenance, "refresh_live_library_resource_routine", refresh
    )
    async with ExecutionRuntime() as runtime:
        await MirrorMaintenance(runtime, paths)._refresh("albums", AsyncSignal())
    refresh.assert_awaited_once()
    assert not MirrorRefreshSlot.for_resource(paths, "albums").fresh()
    assert paths.albums_total.read_text() == "[]"
