"""Compose one complete synchronous New Wine invocation."""

from dataclasses import dataclass

from spotify_manager.application.new_wine import NewWineDependencies
from spotify_manager.application.new_wine import NewWineOptions
from spotify_manager.application.new_wine_observations import WineObservations
from spotify_manager.application.ports.runtime import Clock
from spotify_manager.application.ports.runtime import Messages
from spotify_manager.application.ports.runtime import NoRetry
from spotify_manager.application.ports.runtime import YearClock
from spotify_manager.application.ports.spotify_client import SpotifyClient as Spotify
from spotify_manager.application.wine_cellar import CellarWorkflow
from spotify_manager.application.wine_cellar import Inventory
from spotify_manager.bootstrap.library_data import DEFAULT_ARTIFACT_PATHS
from spotify_manager.bootstrap.mirror_maintenance import MirrorMaintenance
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.legacy.new_wine import LegacyNewWine
from spotify_manager.infrastructure.legacy.wine_cellar import WineCellarAccess
from spotify_manager.interfaces.presenters.new_wine import NewWinePresenter
from spotify_manager.interfaces.presenters.wine_cellar import CellarPresenter
from spotify_manager.interfaces.requests.new_wine import NewWineCallbacks
from spotify_manager.interfaces.requests.new_wine import NewWineStorage


@dataclass(frozen=True)
class CachedWineCellarAccess(WineCellarAccess):
    """Read the working copies while the web runtime maintains them independently."""

    output: Messages
    cancellation: AsyncSignal | None = None
    maintenance: MirrorMaintenance | None = None

    async def inventory(self) -> Inventory:
        """Return the saved candidate IDs for subsequent live membership checks."""
        if self.cancellation is not None and self.cancellation.is_set():
            raise LibraryAnalysisCancelledError("Wine Cellar refill was cancelled.")
        using_working_copies = (
            self.liked_path == DEFAULT_ARTIFACT_PATHS["tracks"]
            and self.albums_path == DEFAULT_ARTIFACT_PATHS["albums"]
        )
        if using_working_copies:
            self.output.echo(
                "Checking Wine Cellar eligibility live using local library copies."
            )
            if self.maintenance is not None:
                self.maintenance.request(("tracks", "albums"))
        return await super().inventory()


def new_wine_dependencies(
    client: Spotify,
    options: NewWineOptions,
    callbacks: NewWineCallbacks,
    storage: NewWineStorage,
    year: int | None,
    clock: Clock,
    local_year: YearClock,
    maintenance: MirrorMaintenance | None = None,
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
        maintenance: Optional web owner of independent working-copy refreshes.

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
        CachedWineCellarAccess(
            client,
            access.retry,
            access,
            storage.log_path,
            storage.liked_tracks_path,
            storage.albums_path,
            callbacks.output,
            storage.mirror_cancel,
            maintenance,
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
