"""Package the Spotify working collections for an offline copy."""

import json
from datetime import UTC
from datetime import datetime
from io import BytesIO
from os import fstat
from pathlib import Path
from zipfile import ZIP_DEFLATED
from zipfile import ZipFile

from spotify_manager.core.library_data.models import ARTIFACT_FILENAMES
from spotify_manager.core.library_data.models import ArtifactName
from spotify_manager.core.library_data.models import payload_sha256
from spotify_manager.core.library_data.models import validate_artifact_payload


_COLLECTIONS: tuple[ArtifactName, ...] = ("artists", "albums", "tracks")


def build_spotify_mirror_archive(paths: dict[ArtifactName, Path]) -> bytes:
    """Return a ZIP of the three working JSON files and their checksums.

    Args:
        paths: Canonical files in the server's working directory.

    Returns:
        The offline archive, with an independent timestamp for each collection.

    Raises:
        OSError: A working copy cannot be read.
        LibraryDataDocumentError: A working copy is invalid JSON or has the wrong shape.
    """
    manifest: dict[str, object] = {
        "captured_at": datetime.now(UTC).isoformat(),
        "source": "Spotify working copies",
    }
    artifacts: dict[str, object] = {}
    output = BytesIO()
    with ZipFile(output, "w", compression=ZIP_DEFLATED, compresslevel=3) as archive:
        for name in _COLLECTIONS:
            artifacts[name] = _add_collection(archive, name, paths[name])
        manifest["artifacts"] = artifacts
        archive.writestr("manifest.json", json.dumps(manifest, indent=2) + "\n")
    return output.getvalue()


def _add_collection(
    archive: ZipFile, name: ArtifactName, path: Path
) -> dict[str, object]:
    with path.open("rb") as file:
        payload = file.read()
        updated_at = datetime.fromtimestamp(fstat(file.fileno()).st_mtime, UTC)
    validate_artifact_payload(name, payload)
    filename = ARTIFACT_FILENAMES[name]
    archive.writestr(filename, payload)
    return {
        "filename": filename,
        "updated_at": updated_at.isoformat(),
        "sha256": payload_sha256(payload),
        "size_bytes": len(payload),
    }
