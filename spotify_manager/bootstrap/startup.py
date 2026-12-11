"""Original process startup integration independent of routine business rules."""


def hydrate_library_data() -> None:
    """Hydrate published Last.fm history while retaining Spotify working copies."""
    from spotify_manager.bootstrap.library_data import hydrate_runtime_scrobbles

    hydrate_runtime_scrobbles()
