"""Original process startup integration independent of routine business rules."""


def hydrate_library_data() -> None:
    """Restore published Last.fm history and an explicitly selected cold-start seed."""
    from spotify_manager.bootstrap.library_data import hydrate_runtime_scrobbles
    from spotify_manager.bootstrap.library_data import seed_packaged_liked_tracks

    hydrate_runtime_scrobbles()
    seed_packaged_liked_tracks()
