"""Compose one complete synchronous New Wine invocation."""

from dataclasses import dataclass

from spotify_manager.application.new_wine import NewWineDependencies
from spotify_manager.application.new_wine import NewWineOptions
from spotify_manager.application.new_wine_observations import WineObservations
from spotify_manager.application.ports.runtime import Clock
from spotify_manager.application.ports.runtime import NoRetry
from spotify_manager.application.ports.runtime import YearClock
from spotify_manager.application.ports.spotify_client import SpotifyClient as Spotify
from spotify_manager.application.wine_cellar import CellarWorkflow
from spotify_manager.application.wine_cellar import Inventory
from spotify_manager.bootstrap.library_data import DEFAULT_ARTIFACT_PATHS
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.legacy.new_wine import LegacyNewWine
from spotify_manager.infrastructure.legacy.wine_cellar import WineCellarAccess
from spotify_manager.interfaces.operations.fresh_mirrors import ensure_fresh_mirrors
from spotify_manager.interfaces.presenters.new_wine import NewWinePresenter
from spotify_manager.interfaces.presenters.wine_cellar import CellarPresenter
from spotify_manager.interfaces.requests.new_wine import NewWineCallbacks
from spotify_manager.interfaces.requests.new_wine import NewWineStorage
from spotify_manager.routines.new_wine import NewWineStateError


@dataclass(frozen=True)
class FreshWineCellarAccess(WineCellarAccess):
    """Refresh the canonical inventory when No Discovery needs candidate IDs."""

    cancellation: AsyncSignal | None = None

    async def inventory(self) -> Inventory:
        """Return the up-to-date working inventory or report a sync failure."""
        using_working_copies = (
            self.liked_path == DEFAULT_ARTIFACT_PATHS["tracks"]
            and self.albums_path == DEFAULT_ARTIFACT_PATHS["albums"]
        )
        if using_working_copies:
            try:
                await ensure_fresh_mirrors(
                    self.client, ("albums", "tracks"), cancellation=self.cancellation
                )
            except LibraryAnalysisCancelledError:
                raise
            except LibrarySyncError as error:
                raise NewWineStateError(str(error)) from error
        return await super().inventory()


def new_wine_dependencies(
    client: Spotify,
    options: NewWineOptions,
    callbacks: NewWineCallbacks,
    storage: NewWineStorage,
    year: int | None,
    clock: Clock,
    local_year: YearClock,
) -> NewWineDependencies:
    """Bind the run-owned interactions and storage without executing a workflow.

    Args:
        client: Caller-owned synchronous Spotify client.
        options: Destinations and execution modes.
        callbacks: Operator decisions, notifications and retry ownership.
        storage: Namespace and persistent file locations.
        year: Review year, or the original local-year fallback.
        clock: UTC timestamp source.
        local_year: Local-calendar year source.

    Returns:
        Dependencies for the named New Wine application use case.
    """
    active_year = year or local_year.year()
    access = LegacyNewWine(
        client,
        callbacks.retry or NoRetry(),
        storage.state_path,
        storage.state_service,
        storage.log_path,
        storage.albums_path,
        storage.liked_tracks_path,
        storage.removed_albums_log_path,
    )
    cellar = CellarWorkflow(
        FreshWineCellarAccess(
            client,
            access.retry,
            access,
            storage.log_path,
            storage.liked_tracks_path,
            storage.albums_path,
            storage.mirror_cancel,
        ),
        CellarPresenter(callbacks.output),
        callbacks.transfer,
    )
    return NewWineDependencies(
        access,
        WineObservations(access, active_year),
        cellar,
        callbacks.choose,
        callbacks.endpoint,
        NewWinePresenter(callbacks.output),
        clock,
        callbacks.progress,
    )
