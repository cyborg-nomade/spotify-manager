"""Coordinate full Spotify working-copy refreshes across local processes."""

import asyncio
import fcntl
import time
from dataclasses import dataclass
from pathlib import Path
from types import TracebackType
from typing import Self
from typing import TextIO

from spotify_manager.application.library_analysis_values import CancelCheck
from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.library_analysis_values import resource_config
from spotify_manager.application.library_analysis_values import scoped_paths
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.domain.library_analysis_values import ResourceName
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.cli_cancellation import check_cli_interruption


_FRESH_FOR_SECONDS = 6 * 60 * 60
_RECENT_LIKES_INTERVAL = 15 * 60


@dataclass(frozen=True)
class MirrorRetryWait:
    """Wait for Spotify's cooldown with the background job's cancellation signal.

    Args:
        cancellation: Safe shutdown signal owned by the refresh job.
    """

    cancellation: AsyncSignal

    async def sleep(self, seconds: float) -> None:
        """Wait for Spotify's cooldown or exit when the job is stopped.

        Args:
            seconds: Delay set by Spotify or the retry policy.

        Raises:
            LibraryAnalysisCancelledError: The refresh received a stop request.
        """
        if await self.cancellation.wait(seconds):
            raise LibraryAnalysisCancelledError("Mirror refresh was cancelled.")


class MirrorRefreshSlot:
    """Own a resource lock and record the time of its latest full live sync."""

    def __init__(
        self, workspace: Path, output: Path, cancellation: CancelCheck | None = None
    ) -> None:
        """Bind the checkpoint workspace and the canonical working path."""
        self._workspace = workspace
        self._output = output
        self._cancellation = cancellation
        self._file: TextIO | None = None

    @classmethod
    def for_resource(
        cls,
        paths: LibraryAnalysisPaths,
        resource: ResourceName,
        cancellation: CancelCheck | None = None,
    ) -> Self:
        """Bind one collection to the existing resource-specific scan workspace."""
        scoped = scoped_paths(paths, resource)
        output, _, _ = resource_config(paths, resource)
        return cls(scoped.checkpoint.parent, output, cancellation)

    async def __aenter__(self) -> Self:
        """Wait for another refresh of this resource to finish."""
        self._workspace.mkdir(parents=True, exist_ok=True)
        handle = (self._workspace / "refresh.lock").open("a")
        try:
            await self._acquire(handle)
        except BaseException:
            handle.close()
            raise
        self._file = handle
        return self

    async def _acquire(self, handle: TextIO) -> None:
        while True:
            check_cli_interruption()
            if self._cancellation is not None and self._cancellation.is_set():
                raise LibraryAnalysisCancelledError("Mirror refresh was cancelled.")
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                await asyncio.sleep(0.25)
            else:
                return

    async def __aexit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        trace: TracebackType | None,
    ) -> None:
        """Release the resource lock on success, failure, or cancellation."""
        if self._file is not None:
            self._file.close()
            self._file = None

    def fresh(self) -> bool:
        """Check evidence of a recent full scan and a usable working path."""
        return self._fresh("full-refresh", _FRESH_FOR_SECONDS)

    def recent_likes_checked(self) -> bool:
        """Check evidence of a recent successful additions pass or full scan."""
        return self._fresh("recent-likes", _RECENT_LIKES_INTERVAL) or self._fresh(
            "full-refresh", _RECENT_LIKES_INTERVAL
        )

    def _fresh(self, name: str, interval: int) -> bool:
        marker = self._workspace / name
        try:
            elapsed = time.time() - marker.stat().st_mtime
            accepted = int(marker.read_text())
            current = self._output.stat().st_mtime_ns
        except FileNotFoundError, ValueError:
            return False
        return 0 <= elapsed < interval and current >= accepted

    def record_full_refresh(self) -> None:
        """Record freshness only after the complete working copy has been accepted."""
        self._record("full-refresh")

    def record_recent_likes(self) -> None:
        """Record a completed check while retaining the last full-scan timestamp."""
        self._record("recent-likes")

    def _record(self, name: str) -> None:
        marker = self._workspace / name
        temporary = marker.with_suffix(".tmp")
        temporary.write_text(str(self._output.stat().st_mtime_ns))
        temporary.replace(marker)
