"""Verify that the authenticated archive preserves the Spotify working bytes."""

import json
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from spotify_manager._auth import PasswordMiddleware
from spotify_manager.api import app
from spotify_manager.core.library_data.models import ARTIFACT_FILENAMES
from spotify_manager.core.library_data.models import payload_sha256
from spotify_manager.interfaces.http.handlers import history_download


def test_archive_is_private_and_contains_three_working_collections(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Deliver checksummed Spotify JSON and leave out unrelated history."""
    paths = {name: tmp_path / filename for name, filename in ARTIFACT_FILENAMES.items()}
    artists = b'[{"name":"Followed Artist","uri":"spotify:artist:sample"}]'
    paths["artists"].write_bytes(artists)
    paths["albums"].write_bytes(b"[]")
    paths["tracks"].write_bytes(b"[]")
    paths["scrobbles"].write_bytes(b'{"scrobbles":[]}')
    monkeypatch.setattr(history_download, "DEFAULT_ARTIFACT_PATHS", paths)
    protected = PasswordMiddleware(app, "download-password")
    with TestClient(protected) as http:
        assert http.get("/library-mirrors/download").status_code == 401
        response = http.get(
            "/library-mirrors/download", headers={"X-App-Password": "download-password"}
        )
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert response.headers["cache-control"] == "no-store"
    with ZipFile(BytesIO(response.content)) as archive:
        assert set(archive.namelist()) == {
            paths["artists"].name,
            paths["albums"].name,
            paths["tracks"].name,
            "manifest.json",
        }
        assert archive.read(paths["artists"].name) == artists
        manifest = json.loads(archive.read("manifest.json"))
    assert manifest["artifacts"]["artists"]["sha256"] == payload_sha256(artists)


@pytest.mark.parametrize("artists", [None, b"not-json"])
def test_invalid_or_missing_mirror_cannot_be_downloaded(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, artists: bytes | None
) -> None:
    """Return a sync instruction while withholding incomplete archives."""
    paths = {name: tmp_path / filename for name, filename in ARTIFACT_FILENAMES.items()}
    if artists is not None:
        paths["artists"].write_bytes(artists)
    monkeypatch.setattr(history_download, "DEFAULT_ARTIFACT_PATHS", paths)
    with TestClient(app) as http:
        response = http.get("/library-mirrors/download")
    assert response.status_code == 409
    assert "Sync saved albums" in response.json()["detail"]
