"""Refresh Spotify collections on demand in the local working directory."""

from dataclasses import dataclass

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.domain.library_analysis_values import ResourceName
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.cli_cancellation import INVOCATION_WAIT
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot
from spotify_manager.interfaces.operations.analyse_library import (
    DEFAULT_LIVE_MIRROR_PATHS,
)
from spotify_manager.interfaces.operations.analyse_library import (
    refresh_live_library_resource_routine,
)


SPOTIFY_COLLECTIONS: tuple[ResourceName, ...] = ("albums", "tracks", "artists")


@dataclass(frozen=True)
class MirrorRetryWait:
    """Keep automatic sync cooldowns interruptible by the calling routine."""

    cancellation: AsyncSignal | None

    async def sleep(self, seconds: float) -> None:
        """Wait for Spotify's cooldown or exit at the job's cancellation signal."""
        if self.cancellation is None:
            await INVOCATION_WAIT.sleep(seconds)
        elif await self.cancellation.wait(seconds):
            raise LibraryAnalysisCancelledError("Mirror refresh was cancelled.")


async def ensure_fresh_mirrors(
    spotify: SpotifyClient,
    resources: tuple[ResourceName, ...],
    paths: LibraryAnalysisPaths = DEFAULT_LIVE_MIRROR_PATHS,
    cancellation: AsyncSignal | None = None,
) -> None:
    """Rebuild missing or expired working copies using the existing retrying scan.

    Args:
        spotify: Authenticated client belonging to this invocation.
        resources: Only the Spotify collections this reader needs.
        paths: Working files and resource-specific checkpoints.
        cancellation: Job cancellation to observe before and during the sync.
    """
    for resource in resources:
        slot = MirrorRefreshSlot.for_resource(paths, resource, cancellation)
        async with slot:
            if not slot.fresh():
                await refresh_live_library_resource_routine(
                    spotify,
                    resource,
                    paths=paths,
                    full_rebuild=True,
                    cancel_check=cancellation,
                    sleep=MirrorRetryWait(cancellation),
                )
                slot.record_full_refresh()
