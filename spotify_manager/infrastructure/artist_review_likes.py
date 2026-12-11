"""Verify complete saved-track credits before applying Artist Review unfollows."""

from dataclasses import dataclass
from dataclasses import field

from spotify_manager.application.artist_review_effects import LikedArtistCredits
from spotify_manager.application.ports.runtime import Retry
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.domain.artist_review_selection import normalize_name
from spotify_manager.domain.artist_review_values import ArtistReviewError
from spotify_manager.domain.library_analysis import rate_limit_delay
from spotify_manager.infrastructure.cli_cancellation import INVOCATION_WAIT
from spotify_manager.infrastructure.cli_cancellation import check_cli_interruption
from spotify_manager.infrastructure.spotify.retry import SpotifyQuotaError
from spotify_manager.infrastructure.spotify.retry import SpotifyRateLimitError


_INCOMPLETE = "Could not verify the complete Spotify liked-track library."


@dataclass
class SavedTrackScan:
    """Validate a complete, stable walk of Spotify's saved-track pages."""

    identities: set[str] = field(default_factory=set)
    credits: LikedArtistCredits = field(default_factory=LikedArtistCredits)
    total: int | None = None

    def accept(self, page: object) -> bool:
        """Record one page and return whether another page is required."""
        if not isinstance(page, dict) or "next" not in page:
            raise ArtistReviewError(_INCOMPLETE)
        total, items = page.get("total"), page.get("items")
        if type(total) is not int or not isinstance(items, list):
            raise ArtistReviewError(_INCOMPLETE)
        offset = len(self.identities)
        if page.get("offset") != offset or self.total not in (None, total):
            raise ArtistReviewError(_INCOMPLETE)
        self.total = total
        for item in items:
            self._accept_track(item)
        more = len(self.identities) < total
        if len(self.identities) > total or more != (page["next"] is not None):
            raise ArtistReviewError(_INCOMPLETE)
        if more and (not items or not isinstance(page["next"], str)):
            raise ArtistReviewError(_INCOMPLETE)
        return more

    def _accept_track(self, item: object) -> None:
        track = item.get("track") if isinstance(item, dict) else None
        if not isinstance(track, dict):
            raise ArtistReviewError(_INCOMPLETE)
        identity = track.get("uri")
        if not isinstance(identity, str) or not identity or identity in self.identities:
            raise ArtistReviewError(_INCOMPLETE)
        self.identities.add(identity)
        artists = track.get("artists")
        if not isinstance(artists, list) or not artists:
            raise ArtistReviewError(_INCOMPLETE)
        for artist in artists:
            self._accept_credit(artist)

    def _accept_credit(self, artist: object) -> None:
        if not isinstance(artist, dict):
            raise ArtistReviewError(_INCOMPLETE)
        identity, name = artist.get("id"), artist.get("name")
        if isinstance(identity, str) and identity:
            self.credits.ids.add(identity)
        if isinstance(name, str) and name.strip():
            self.credits.names.add(normalize_name(name))
            return
        if not isinstance(identity, str) or not identity:
            raise ArtistReviewError(_INCOMPLETE)


async def liked_artist_credits(
    spotify: SpotifyClient, retry: Retry
) -> LikedArtistCredits:
    """Read every live saved-track credit or raise before any unfollow."""
    scan = SavedTrackScan()
    while True:
        check_cli_interruption()
        page = await _saved_tracks_page(spotify, retry, len(scan.identities))
        if not scan.accept(page):
            return scan.credits


async def _saved_tracks_page(
    spotify: SpotifyClient, retry: Retry, offset: int
) -> object:
    cooldowns = 0
    while True:
        try:
            return await _read_saved_tracks(spotify, retry, offset)
        except SpotifyQuotaError:
            raise
        except SpotifyRateLimitError as error:
            cooldowns += 1
            delay = rate_limit_delay(error.retry_after_seconds, cooldowns)
            await INVOCATION_WAIT.sleep(delay)


async def _read_saved_tracks(
    spotify: SpotifyClient, retry: Retry, offset: int
) -> object:
    for attempt in retry.attempts("verifying live likes before unfollowing"):
        async with attempt:
            page = await spotify.current_user_saved_tracks(limit=50, offset=offset)
    return page
