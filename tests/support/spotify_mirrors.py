"""Seed completed local Spotify collections for consumers of the mirror cache."""

from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.library_analysis_values import resource_config
from spotify_manager.application.library_analysis_values import scoped_paths
from spotify_manager.domain.library_analysis_values import ResourceName
from spotify_manager.infrastructure.mirror_refresh_slot import MirrorRefreshSlot


def seed_completed_mirrors(
    paths: LibraryAnalysisPaths, resources: tuple[ResourceName, ...]
) -> None:
    """Keep supplied fixture bytes and seed empty collections where needed."""
    for resource in resources:
        target, _, _ = resource_config(paths, resource)
        if not target.exists():
            target.write_text("[]")
        scoped_paths(paths, resource).checkpoint.parent.mkdir(
            parents=True, exist_ok=True
        )
        MirrorRefreshSlot.for_resource(paths, resource).record_full_refresh()
