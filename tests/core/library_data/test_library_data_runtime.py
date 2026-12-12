"""Compatibility checks for durable-library composition and fallback behavior."""

import json
from pathlib import Path
from unittest.mock import Mock

import pytest

from spotify_manager.bootstrap import library_data
from spotify_manager.bootstrap.library_data import configured_library_store
from spotify_manager.core.library_data import LibraryDataConfigurationError
from spotify_manager.core.library_data.models import ArtifactMetadata
from spotify_manager.core.library_data.models import ArtifactName
from spotify_manager.core.library_data.models import LibraryDataSnapshot
from spotify_manager.core.library_data.models import new_manifest
from spotify_manager.core.library_data.models import payload_sha256
from spotify_manager.core.library_data.runtime import get_library_data_service
from spotify_manager.core.library_data.runtime import hydrate_runtime_library_data
from spotify_manager.core.library_data.runtime import publish_managed_path
from spotify_manager.core.library_data.runtime import reset_library_data_service
from spotify_manager.infrastructure.huggingface.library_data_store import (
    HubLibraryDataStore,
)


def test_runtime_uses_configured_local_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Keep the configured library singleton and its reset behavior.

    Args:
        tmp_path: Isolated working directory.
        monkeypatch: Scoped environment patch manager.
    """
    monkeypatch.setenv("SPOTIFY_MANAGER_DATA_BACKEND", "local")
    monkeypatch.setenv("SPOTIFY_MANAGER_DATA_LOCAL_ROOT", str(tmp_path / "data"))
    service = get_library_data_service()
    assert service is get_library_data_service()
    assert service.snapshot().document["artifacts"] == {}
    reset_library_data_service()
    assert get_library_data_service() is not service


def test_runtime_uses_configured_hub_dataset() -> None:
    """Construct the configured library adapter without private factory patches."""
    store = configured_library_store(
        {
            "SPOTIFY_MANAGER_DATA_BACKEND": "hub",
            "SPOTIFY_MANAGER_DATA_REPO": "owner/data",
            "SPOTIFY_MANAGER_DATA_MANIFEST": "library.json",
            "SPOTIFY_MANAGER_DATA_TOKEN": "test-token",
        }
    )
    assert isinstance(store, HubLibraryDataStore)
    assert (store.repo_id, store.manifest_filename, store.token) == (
        "owner/data",
        "library.json",
        "test-token",
    )


def test_runtime_rejects_unknown_backend(monkeypatch: pytest.MonkeyPatch) -> None:
    """Retain rejection of unsupported library backends.

    Args:
        monkeypatch: Scoped environment patch manager.
    """
    monkeypatch.setenv("SPOTIFY_MANAGER_DATA_BACKEND", "database")
    with pytest.raises(LibraryDataConfigurationError, match="hub.*local"):
        get_library_data_service()


def test_runtime_ignores_unmanaged_path(tmp_path: Path) -> None:
    """Avoid publishing files outside the canonical artifact mapping.

    Args:
        tmp_path: Isolated working directory.
    """
    assert publish_managed_path(tmp_path / "other.json", source="test") is False


@pytest.mark.parametrize("name", ["albums", "tracks", "artists"])
def test_routine_spotify_update_stays_local(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, name: ArtifactName
) -> None:
    """Keep accepted working bytes in place without touching the publication store."""
    working = tmp_path / "mirror.json"
    working.write_text("[]")
    monkeypatch.setitem(library_data._PATH_TO_ARTIFACT, working.resolve(), name)
    assert publish_managed_path(working, source="routine") is False
    assert working.read_text() == "[]"
    snapshot = get_library_data_service().snapshot()
    assert snapshot.document["artifacts"] == {}


def test_non_strict_hydration_keeps_fallbacks(monkeypatch: pytest.MonkeyPatch) -> None:
    """Retain fallback statuses and strict-mode error propagation.

    Args:
        monkeypatch: Scoped environment patch manager.
    """
    monkeypatch.setenv("SPOTIFY_MANAGER_DATA_BACKEND", "database")
    statuses = hydrate_runtime_library_data()
    assert len(statuses) == 4
    assert all(status.local_current is False for status in statuses)
    with pytest.raises(LibraryDataConfigurationError):
        hydrate_runtime_library_data(strict=True)


@pytest.mark.parametrize("tracks_match", [True, False])
def test_seed_requires_the_packaged_bytes_and_matching_retained_digest(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, tracks_match: bool
) -> None:
    """Only restore the expected artifact over the explicitly selected starter."""
    path = tmp_path / "liked_tracks_total.json"
    path.write_bytes(b"[]")
    retained = payload_sha256(b"[1]")
    manifest = new_manifest()
    manifest["artifacts"]["tracks"] = ArtifactMetadata(
        path.name,
        "artifacts/tracks.json.gz",
        retained,
        3,
        "2026-12-09T03:49:11Z",
        "retained mirror",
    ).as_dict()
    snapshot = LibraryDataSnapshot(manifest, "retained-revision")
    service = Mock()
    service.snapshot.return_value = snapshot
    monkeypatch.setitem(library_data.DEFAULT_ARTIFACT_PATHS, "tracks", path)
    monkeypatch.setattr(
        library_data, "get_library_data_service", Mock(return_value=service)
    )
    path.with_name("liked_tracks_seed.json").write_text(
        json.dumps(
            {
                "packaged": payload_sha256(b"[]"),
                "retained": retained if tracks_match else payload_sha256(b"[2]"),
            }
        )
    )
    library_data.seed_packaged_liked_tracks()
    if tracks_match:
        service.hydrate.assert_called_once_with("tracks", snapshot=snapshot)
    else:
        service.hydrate.assert_not_called()
    service.reset_mock()
    path.write_bytes(b"[3]")
    library_data.seed_packaged_liked_tracks()
    service.snapshot.assert_not_called()


def test_infrastructure_packages_expose_lazy_adapters() -> None:
    """Keep the existing lazy infrastructure imports and unknown-name errors."""
    import spotify_manager.infrastructure.huggingface as hub
    import spotify_manager.infrastructure.persistence as persistence

    assert hub.HubLibraryDataStore.__name__ == "HubLibraryDataStore"
    assert hub.HubStateStore.__name__ == "HubStateStore"
    assert persistence.JsonLibraryDataStore.__name__ == "JsonLibraryDataStore"
    assert persistence.JsonStateStore.__name__ == "JsonStateStore"
    with pytest.raises(AttributeError):
        hub.__getattr__("UnknownStore")
