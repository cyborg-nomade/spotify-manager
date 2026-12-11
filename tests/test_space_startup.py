"""Verify the Space entry point exposes only App 5 to the web process."""

import os
import subprocess
from pathlib import Path

import pytest


START = Path(__file__).resolve().parents[1] / "start.sh"
APP5_CACHE = '{"refresh_token":"test-app5-refresh-token"}'
CREDENTIAL_PREFIXES = ("SPOTIPY_", "APP5_", "APP6_", "APP7_", "APP8_")


@pytest.fixture
def space_environment(tmp_path: Path) -> dict[str, str]:
    """Provide dummy credentials and a child process that records its environment."""
    uvicorn = tmp_path / "uvicorn"
    uvicorn.write_text("#!/bin/sh\nexec env\n")
    uvicorn.chmod(0o700)
    return {
        "PATH": f"{tmp_path}:{os.defpath}",
        "APP_PASSWORD": "preview",
        "SPOTIPY_CLIENT_ID": "old-primary",
        "spotipy_client_secret": "old-primary-secret",
        "SPOTIPY_CACHE_JSON": '{"refresh_token":"old-primary"}',
        "SPOTIPY_REDIRECT_URI": "http://127.0.0.1:8080/callback",
        "APP5_CLIENT_ID": "selected-client",
        "APP5_CLIENT_SECRET": "selected-secret",
        "APP5_SPOTIPY_CACHE_JSON": APP5_CACHE,
        "APP5_SPOTIPY_CACHE_PATH": str(tmp_path / "oauth" / "app5.json"),
        "APP6_CLIENT_ID": "unused-app6",
        "app6_client_secret": "unused-secret",
        "APP7_SPOTIPY_CACHE_JSON": '{"refresh_token":"unused-app7"}',
        "App8_Client_Id": "unused-app8",
    }


def test_space_launch_uses_only_app5(
    tmp_path: Path, space_environment: dict[str, str]
) -> None:
    """Seed App 5 and discard legacy aliases before starting the server."""
    result = subprocess.run(
        ["/bin/bash", START],
        cwd=tmp_path,
        env=space_environment,
        check=True,
        capture_output=True,
        text=True,
        timeout=10,
    )
    expected_cache = Path(space_environment["APP5_SPOTIPY_CACHE_PATH"])
    assert expected_cache.read_text() == APP5_CACHE
    assert expected_cache.stat().st_mode & 0o777 == 0o600
    assert sorted(expected_cache.parent.iterdir()) == [expected_cache]
    status, *lines = result.stdout.splitlines()
    assert status == "start.sh: seeded sole Spotify token cache for app5"
    credentials = {row for row in lines if row.upper().startswith(CREDENTIAL_PREFIXES)}
    assert credentials == {
        "SPOTIPY_CLIENT_ID=selected-client",
        "SPOTIPY_CLIENT_SECRET=selected-secret",
        f"SPOTIPY_CACHE_PATH={expected_cache}",
        "SPOTIPY_REDIRECT_URI=http://127.0.0.1:8080/callback",
    }


@pytest.mark.parametrize(
    "missing",
    ["APP5_CLIENT_ID", "APP5_CLIENT_SECRET", "APP5_SPOTIPY_CACHE_JSON"],
)
def test_space_launch_requires_complete_app5(
    tmp_path: Path, space_environment: dict[str, str], missing: str
) -> None:
    """Fail before running the server if the App 5 grant is incomplete."""
    del space_environment[missing]
    result = subprocess.run(
        ["/bin/bash", START],
        cwd=tmp_path,
        env=space_environment,
        check=False,
        capture_output=True,
        text=True,
        timeout=10,
    )
    assert result.returncode != 0
    assert missing in result.stderr
    assert result.stdout == ""
    assert not Path(space_environment["APP5_SPOTIPY_CACHE_PATH"]).exists()
