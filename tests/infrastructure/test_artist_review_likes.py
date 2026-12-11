"""Verify that live unfollow checks recover from ordinary Spotify throttles."""

from typing import cast
from unittest.mock import AsyncMock

import pytest

from spotify_manager.application.ports.runtime import NoRetry
from spotify_manager.application.ports.spotify_client import SpotifyClient
from spotify_manager.infrastructure import artist_review_likes
from spotify_manager.infrastructure.spotify.retry import SpotifyRateLimitError


@pytest.mark.asyncio
async def test_live_check_retries_same_page_after_each_reported_cooldown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Wait for each Retry-After value before trusting a completed scan."""
    client = AsyncMock(spec=SpotifyClient)
    client.current_user_saved_tracks.side_effect = [
        SpotifyRateLimitError(7),
        SpotifyRateLimitError(19),
        {"items": [], "offset": 0, "total": 0, "next": None},
    ]
    wait = AsyncMock()
    monkeypatch.setattr(artist_review_likes, "INVOCATION_WAIT", wait)

    evidence = await artist_review_likes.liked_artist_credits(
        cast(SpotifyClient, client), NoRetry()
    )

    assert evidence.ids == set()
    assert [call.args for call in wait.sleep.await_args_list] == [(7,), (19,)]
    pages = client.current_user_saved_tracks.await_args_list
    assert [call.kwargs["offset"] for call in pages] == [0, 0, 0]
