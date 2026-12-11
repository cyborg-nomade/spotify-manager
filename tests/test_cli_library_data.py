"""CLI contracts for durable canonical library files."""

from typer.testing import CliRunner

from spotify_manager import main


def test_library_data_status_and_manual_seed() -> None:
    """Report a manually seeded library artifact through the public CLI."""
    from spotify_manager.core.library_data.runtime import DEFAULT_ARTIFACT_PATHS

    DEFAULT_ARTIFACT_PATHS["scrobbles"].write_text('{"scrobbles":[]}', encoding="utf-8")
    runner = CliRunner()

    seeded = runner.invoke(
        main.app,
        ["library-data-push", "--yes"],
    )
    status = runner.invoke(main.app, ["library-data-status"], terminal_width=180)

    assert seeded.exit_code == 0
    assert "Published scrobbles at revision" in seeded.output
    assert status.exit_code == 0
    assert "Shared library data" in status.output
    assert "manual CLI" in status.output
    assert "publication" in status.output


def test_manual_push_rejects_mixed_selection_before_publishing() -> None:
    """Reject explicit Spotify mirror pushes before publishing any scrobbles."""
    from spotify_manager.core.library_data.runtime import get_library_data_service

    result = CliRunner().invoke(
        main.app,
        ["library-data-push", "-a", "scrobbles", "-a", "albums", "--yes"],
    )
    assert result.exit_code == 2
    assert "Spotify mirror publication is paused" in result.output
    snapshot = get_library_data_service().snapshot()
    assert snapshot.document["artifacts"] == {}


def test_library_data_command_rejects_unknown_artifact() -> None:
    """Reject unsupported artifact names with the existing CLI error."""
    result = CliRunner().invoke(
        main.app,
        ["library-data-pull", "--artifact", "playlists"],
    )

    assert result.exit_code == 2
    assert "Unknown library-data artifact" in result.output
