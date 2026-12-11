"""Explicit artist review CLI execution, prompts and presentation."""

from dataclasses import dataclass
from typing import Never

import typer
from rich.console import Console
from rich.progress import Progress
from rich.table import Table
from spotipy.exceptions import SpotifyException

from spotify_manager.domain.artist_review_values import ReleaseCandidate
from spotify_manager.infrastructure.cli_cancellation import check_cli_interruption
from spotify_manager.interfaces.cli.display import ConsoleDisplay
from spotify_manager.interfaces.cli.display import ProgressDisplay
from spotify_manager.interfaces.cli.resources import CliResources
from spotify_manager.interfaces.cli.terminal import TerminalPrompt
from spotify_manager.interfaces.operations import (
    review_album_limits as review_album_limits,
)
from spotify_manager.interfaces.operations import review_artists as artist_review
from spotify_manager.interfaces.operations.fresh_mirrors import ensure_fresh_mirrors


@dataclass(kw_only=True)
class ArtistReviewCLI:
    """Run followed-artist review with terminal choices.

    Args:
        runtime: Lazy client, configuration and shared-service resources.
        progress_display: Rich console, table and live-status constructors.
        display: Rich console, table and live-status constructors.
    """

    runtime: CliResources

    progress_display: ProgressDisplay
    display: ConsoleDisplay

    async def _prompt_artist_track_choice(
        self,
        console: Console,
        artist: object,
        candidates: tuple[artist_review.TrackCandidate, ...],
        progress: Progress | None,
    ) -> str:
        """Prompt for one ambiguous ranked track.

        Args:
            console: Rich console receiving this command's output.
            artist: Artist supplied by the caller.
            candidates: Ordered choices offered by the routine.
            progress: Active progress display to suspend while prompting.

        Returns:
            The original value selected or formatted by this adapter.
        """
        if progress is not None:
            progress.stop()
        try:
            table = self.display.create_table(
                title=f"Choose a track for {getattr(artist, 'name', '')}"
            )
            table.add_column("#", justify="right")
            table.add_column("Track")
            table.add_column("Release")
            table.add_column("Primary artist")
            table.add_column("Rank", justify="right")
            for index, candidate in enumerate(candidates, start=1):
                table.add_row(
                    str(index),
                    candidate.name,
                    candidate.album,
                    candidate.primary_artist_name,
                    str(candidate.rank),
                )
            console.print(table)
            choices = [str(index) for index in range(1, len(candidates) + 1)]
            response = await TerminalPrompt(self.display.prompt).ask(
                "Track number / [s]kip this run / [q]uit",
                choices=[*choices, "s", "q"],
                console=console,
            )
            if response == "s":
                return artist_review.CHOICE_SKIP
            if response == "q":
                return artist_review.CHOICE_QUIT
            return candidates[int(response) - 1].spotify_id
        finally:
            if progress is not None:
                progress.start()

    async def _prompt_artist_release_choice(
        self,
        console: Console,
        artist: object,
        candidates: tuple[artist_review.ReleaseCandidate, ...],
        allow_decline: bool,
        progress: Progress | None,
    ) -> str:
        """Prompt for one eligible release, with an optional permanent decline.

        Args:
            console: Rich console receiving this command's output.
            artist: Artist supplied by the caller.
            candidates: Ordered choices offered by the routine.
            allow_decline: Allow decline supplied by the caller.
            progress: Active progress display to suspend while prompting.

        Returns:
            The original value selected or formatted by this adapter.
        """
        if progress is not None:
            progress.stop()
        try:
            return await self._read_artist_release_choice(
                console, artist, candidates, allow_decline, progress
            )
        finally:
            if progress is not None:
                progress.start()

    async def _run_review_artists(self, refresh_cache: bool, limit: int | None) -> None:
        """Review followed artists and place one track in the matching queue.

        Args:
            refresh_cache: Refresh cache supplied by the caller.
            limit: Limit supplied by the caller.
        """
        self._review_artists_console = self.display.create_console()
        self._review_artists_progress_ref: Progress | None = None
        configuration = await self.runtime.configuration()
        try:
            playlists = artist_review.QueuePlaylists.from_references(
                configuration.the_queue_playlist,
                configuration.the_queue_2_playlist,
                configuration.the_queue_3_playlist,
            )
        except artist_review.ArtistReviewConfigError as exc:
            self._report_review_artists_configuration_failure(exc)
        try:
            with self.progress_display.create_progress(
                self.progress_display.spinner_column(),
                self.progress_display.text_column(
                    "[progress.description]{task.description}"
                ),
                self.progress_display.bar_column(),
                self.progress_display.complete_column(),
                self.progress_display.time_column(),
                console=self._review_artists_console,
                transient=True,
            ) as self._review_artists_progress:
                self._review_artists_progress_ref = self._review_artists_progress
                self._review_artists_task_id = self._review_artists_progress.add_task(
                    "Reviewing artists", total=None
                )
                client = await self.runtime.review_client()
                await ensure_fresh_mirrors(client, ("artists", "tracks"))
                summary = await artist_review.review_artists(
                    client,
                    playlists,
                    track_choice_reader=ReviewArtistsInteraction(self),
                    release_choice_reader=ReviewArtistsInteraction(self),
                    echo=ReviewArtistsInteraction(self),
                    progress_callback=ReviewArtistsInteraction(self),
                    refresh_cache=refresh_cache,
                    limit=limit,
                )
        except artist_review.SpotifyRateLimitError as exc:
            self._report_review_artists_rate_limit(exc)
        except artist_review.SpotifyTransientServerError as exc:
            self._report_review_artists_server_failure(exc)
        except artist_review.ArtistReviewError as exc:
            self._report_review_artists_artist_review_failure(exc)
        except SpotifyException as exc:
            self._report_review_artists_spotify_spotify_failure(exc)
        self._show_review_artists(summary)

    def _review_artists_echo(self, line: str = "") -> None:
        """Review artists echo.

        Args:
            line: Line supplied by the caller.
        """
        style = None
        if line.startswith("Auto-unfollowed"):
            style = "bold red"
        elif line.startswith("Planned automatic unfollow"):
            style = "yellow"
        elif line.startswith("Queued"):
            style = "bold green"
        elif line.startswith("Moved"):
            style = "bold cyan"
        elif line.startswith("Already queued") or line.startswith("Kept"):
            style = "green"
        elif line.startswith("Declined") or line.startswith("No eligible"):
            style = "dim yellow"
        elif line.startswith("No unliked"):
            style = "dim yellow"
        self._review_artists_console.print(line, style=style, markup=False)

    def _review_artists_update_progress(
        self, position: int, total: int, artist_name: str
    ) -> None:
        self._review_artists_progress.update(
            self._review_artists_task_id,
            completed=position,
            total=total,
            description=f"Reviewing artists: {artist_name}",
        )

    async def _review_artists_ask_artist_track_choice(
        self, artist: object, candidates: tuple[artist_review.TrackCandidate, ...]
    ) -> str:
        return await self._prompt_artist_track_choice(
            self._review_artists_console,
            artist,
            candidates,
            self._review_artists_progress_ref,
        )

    async def _review_artists_ask_artist_release_choice(
        self,
        artist: object,
        candidates: tuple[artist_review.ReleaseCandidate, ...],
        allow_decline: bool,
    ) -> str:
        return await self._prompt_artist_release_choice(
            self._review_artists_console,
            artist,
            candidates,
            allow_decline,
            self._review_artists_progress_ref,
        )

    def _report_review_artists_rate_limit(
        self, exc: artist_review.SpotifyRateLimitError
    ) -> Never:
        self._review_artists_console.print(
            (
                f"Spotify rate limit reached. "
                f"{review_album_limits.format_retry_after(exc.retry_after_seconds)}"
                f"."
            ),
            style="bold yellow",
        )
        self._review_artists_console.print(
            "Artist review progress and pending automatic decisions were saved.",
            style="yellow",
        )
        raise typer.Exit(code=0) from exc

    def _report_review_artists_server_failure(
        self, exc: artist_review.SpotifyTransientServerError
    ) -> Never:
        self._review_artists_console.print(
            review_album_limits.format_transient_spotify_failure(exc) + ".",
            style="bold yellow",
        )
        self._review_artists_console.print(
            "Artist review progress and pending automatic decisions were saved.",
            style="yellow",
        )
        raise typer.Exit(code=0) from exc

    def _report_review_artists_configuration_failure(
        self, exc: artist_review.ArtistReviewConfigError
    ) -> Never:
        self._review_artists_console.print(str(exc), style="bold red")
        raise typer.Exit(code=1) from exc

    def _report_review_artists_artist_review_failure(
        self, exc: artist_review.ArtistReviewError
    ) -> Never:
        self._review_artists_console.print(str(exc), style="bold red")
        raise typer.Exit(code=1) from exc

    def _report_review_artists_spotify_spotify_failure(
        self, exc: SpotifyException
    ) -> Never:
        self._review_artists_console.print(
            f"Spotify request failed (HTTP {exc.http_status}): {exc.msg}",
            style="bold red",
        )
        raise typer.Exit(code=1) from exc

    def _show_review_artists(self, summary: artist_review.ArtistReviewSummary) -> None:
        """Show review artists.

        Args:
            summary: Completed routine outcome to render.
        """
        table = self.display.create_table(
            title="Artist review paused" if summary.paused else "Artist review complete"
        )
        table.add_column("Reviewed", justify="right")
        table.add_column("Unfollowed", justify="right", style="red")
        table.add_column("Queued", justify="right", style="green")
        table.add_column("Moved", justify="right", style="cyan")
        table.add_column("Already queued", justify="right")
        table.add_column("Declined", justify="right")
        table.add_column("No action", justify="right")
        table.add_column("Skipped", justify="right", style="yellow")
        table.add_row(
            str(summary.reviewed),
            str(summary.unfollowed),
            str(summary.queued),
            str(summary.moved),
            str(summary.already_queued),
            str(summary.declined),
            str(summary.no_action),
            str(summary.skipped),
        )
        self._review_artists_console.print(table)

    async def _read_artist_release_choice(
        self,
        console: Console,
        artist: object,
        candidates: tuple[artist_review.ReleaseCandidate, ...],
        allow_decline: bool,
        progress: Progress | None,
    ) -> str:
        """Read artist release choice.

        Args:
            console: Rich console receiving this command's output.
            artist: Artist supplied by the caller.
            candidates: Ordered choices offered by the routine.
            allow_decline: Allow decline supplied by the caller.
            progress: Active progress display to suspend while prompting.

        Returns:
            The original value selected or formatted by this adapter.
        """
        artist_name = getattr(artist, "name", "")
        if allow_decline:
            action = await TerminalPrompt(self.display.prompt).ask(
                f"Add {artist_name} to queue 3?",
                choices=["y", "n", "s", "q"],
                default="n",
                console=console,
            )
            if action == "n":
                return artist_review.CHOICE_DECLINE
            if action == "s":
                return artist_review.CHOICE_SKIP
            if action == "q":
                return artist_review.CHOICE_QUIT
        eligible_indexes = self._show_eligible_releases(
            console, artist, artist_name, candidates
        )
        choices = [str(index) for index in eligible_indexes]
        response = await TerminalPrompt(self.display.prompt).ask(
            "Eligible release number / [s]kip this run / [q]uit",
            choices=[*choices, "s", "q"],
            console=console,
        )
        if response == "s":
            return artist_review.CHOICE_SKIP
        if response == "q":
            return artist_review.CHOICE_QUIT
        return candidates[int(response) - 1].spotify_id

    def _row_artist_release_choice_candidate(
        self,
        artist_id: str,
        candidate: ReleaseCandidate,
        eligible_indexes: list[int],
        index: int,
        table: Table,
    ) -> None:
        eligible = candidate.is_eligible_for(artist_id)
        if eligible:
            eligible_indexes.append(index)
        table.add_row(
            str(index),
            candidate.name,
            candidate.release_type,
            candidate.release_date,
            candidate.first_track_name or "No track",
            candidate.first_track_primary_artist_name or "Unknown",
            "yes" if eligible else "no",
            style=None if eligible else "dim",
        )

    def _show_eligible_releases(
        self,
        console: Console,
        artist: object,
        artist_name: str,
        candidates: tuple[artist_review.ReleaseCandidate, ...],
    ) -> list[int]:
        """Show eligible releases.

        Args:
            console: Rich console receiving this command's output.
            artist: Artist supplied by the caller.
            artist_name: Artist name supplied by the caller.
            candidates: Ordered choices offered by the routine.

        Returns:
            The original value selected or formatted by this adapter.
        """
        table = self.display.create_table(title=f"Choose a release for {artist_name}")
        table.add_column("#", justify="right")
        table.add_column("Release")
        table.add_column("Type")
        table.add_column("Date")
        table.add_column("First track")
        table.add_column("First artist")
        table.add_column("Eligible")
        eligible_indexes: list[int] = []
        artist_id = getattr(artist, "spotify_id", "")
        for index, candidate in enumerate(candidates, start=1):
            self._row_artist_release_choice_candidate(
                artist_id, candidate, eligible_indexes, index, table
            )
        console.print(table)
        return eligible_indexes


@dataclass(frozen=True)
class ReviewArtistsInteraction:
    """Own command-specific terminal interaction.

    Args:
        owner: Command instance owning this display and its progress state.
    """

    owner: ArtistReviewCLI

    def echo(self, message: str) -> None:
        """Present the command's original message.

        Args:
            message: Complete original text.
        """
        self.owner._review_artists_echo(message)

    def progress(self, position: int, total: int, artist_name: str) -> None:
        """Present the command's original progress.

        Args:
            position: Original position.
            total: Original total.
            artist_name: Original artist name.
        """
        check_cli_interruption()
        self.owner._review_artists_update_progress(position, total, artist_name)

    async def choose_track(
        self, artist: object, candidates: tuple[artist_review.TrackCandidate, ...]
    ) -> str:
        """Use this command's fixed choose track prompt.

        Args:
            artist: Original operator prompt value.
            candidates: Original operator prompt value.

        Returns:
            Original operator response.
        """
        return await self.owner._review_artists_ask_artist_track_choice(
            artist, candidates
        )

    async def choose_release(
        self,
        artist: object,
        candidates: tuple[artist_review.ReleaseCandidate, ...],
        allow_decline: bool,
    ) -> str:
        """Use this command's fixed choose release prompt.

        Args:
            artist: Original operator prompt value.
            candidates: Original operator prompt value.
            allow_decline: Original operator prompt value.

        Returns:
            Original operator response.
        """
        return await self.owner._review_artists_ask_artist_release_choice(
            artist, candidates, allow_decline
        )
