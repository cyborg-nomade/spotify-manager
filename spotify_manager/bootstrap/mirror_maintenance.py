"""Schedule private working-copy refreshes on the web lifespan."""

import logging
from dataclasses import dataclass
from typing import Literal

from spotipy.exceptions import SpotifyException
from spotipy.oauth2 import SpotifyOauthError

from spotify_manager.application.library_analysis_checkpoint import new_checkpoint
from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.library_analysis_values import scoped_paths
from spotify_manager.application.liked_track_additions import (
    refresh_liked_track_additions,
)
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.bootstrap.execution import ExecutionRuntime
from spotify_manager.bootstrap.library_analysis import analysis_files
from spotify_manager.bootstrap.library_analysis import analysis_session
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot
from spotify_manager.infrastructure.spotify.retry import SpotifyRateLimitError
from spotify_manager.interfaces.operations.analyse_library import (
    DEFAULT_LIVE_MIRROR_PATHS,
)
from spotify_manager.interfaces.operations.analyse_library import (
    refresh_live_library_resource_routine,
)
from spotify_manager.interfaces.operations.fresh_mirrors import MirrorRetryWait


type MaintainedMirror = Literal["albums", "tracks"]
_LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class MirrorMaintenance:
    """Request independent working-copy maintenance over the owned Spotify runtime.

    Args:
        runtime: Lifespan owner of clients and background tasks.
        paths: Local working files and resource checkpoints.
    """

    runtime: ExecutionRuntime
    paths: LibraryAnalysisPaths = DEFAULT_LIVE_MIRROR_PATHS

    def request(self, resources: tuple[MaintainedMirror, ...]) -> None:
        """Schedule one task per requested collection without waiting for any API call.

        Args:
            resources: Collections to check against their individual refresh intervals.
        """
        for resource in resources:
            cancel = AsyncSignal()
            self.runtime.jobs.start_once(
                self._refresh(resource, cancel),
                cancel,
                f"mirror-maintenance-{resource}",
            )

    def echo(self, message: str) -> None:
        """Log resumable background progress and retry delays.

        Args:
            message: Existing library-analysis progress or cooldown notice.
        """
        _LOGGER.info("%s", message)

    async def _refresh(self, resource: MaintainedMirror, cancel: AsyncSignal) -> None:
        slot = MirrorRefreshSlot.for_resource(self.paths, resource, cancel)
        try:
            async with slot:
                await self._refresh_locked(resource, slot, cancel)
        except LibraryAnalysisCancelledError:
            return
        except (
            LibrarySyncError,
            SpotifyRateLimitError,
            SpotifyException,
            SpotifyOauthError,
            OSError,
            ValueError,
        ):
            _LOGGER.warning("Spotify %s mirror refresh failed", resource, exc_info=True)

    async def _refresh_locked(
        self, resource: MaintainedMirror, slot: MirrorRefreshSlot, cancel: AsyncSignal
    ) -> None:
        if resource == "albums" and slot.fresh():
            return
        if resource == "tracks" and slot.recent_likes_checked():
            return
        spotify = await self.runtime.client("analysis")
        if resource == "tracks" and (
            await self._recent_likes(spotify, cancel) or slot.fresh()
        ):
            slot.record_recent_likes()
            return
        await refresh_live_library_resource_routine(
            spotify,
            resource,
            echo=self,
            paths=self.paths,
            full_rebuild=True,
            cancel_check=cancel,
            sleep=MirrorRetryWait(cancel),
        )
        slot.record_full_refresh()

    async def _recent_likes(self, spotify: SpotifyClient, cancel: AsyncSignal) -> bool:
        paths = scoped_paths(self.paths, "tracks")
        checkpoint = await new_checkpoint(analysis_files(), paths)
        session = analysis_session(
            paths,
            checkpoint,
            spotify,
            echo=self,
            cancel_check=cancel,
            sleep=MirrorRetryWait(cancel),
        )
        return await refresh_liked_track_additions(session)
