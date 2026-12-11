"""Verify the single-app retry behavior used by the Space."""

import json

import pytest
from spotipy.exceptions import SpotifyException

from spotify_manager.application.ports.spotify_async import HttpMethod
from spotify_manager.application.ports.spotify_async import SpotifyJson
from spotify_manager.application.ports.spotify_async import SpotifyRequest
from spotify_manager.infrastructure.async_signal import JOB_CANCELLATION
from spotify_manager.infrastructure.async_signal import AsyncSignal
from spotify_manager.infrastructure.spotify_async.retries import RetryProfile
from tests.spotify_async.memory import ResponseSpec
from tests.spotify_async.memory import TokenMemory
from tests.spotify_async.memory import transport_memory


@pytest.mark.parametrize(
    ("method", "reported", "expected"),
    [("GET", "37", 37), ("POST", "37", 37), ("GET", None, 1)],
)
async def test_single_app_retries_throttling_on_the_same_request(
    method: HttpMethod,
    reported: str | None,
    expected: int,
) -> None:
    """Wait for Spotify's delay and retry a rejected read or write with the same app."""
    memory = transport_memory(
        [
            ResponseSpec(
                429,
                {"error": {"message": "Too many requests"}},
                headers={"Retry-After": reported} if reported is not None else {},
            ),
            ResponseSpec(payload={"ok": True}),
        ],
        profile=RetryProfile(0, 0, (999,), rate_limit_retries=3),
    )
    payload: SpotifyJson = (
        {"uris": ["spotify:track:example"]} if method == "POST" else None
    )
    request = SpotifyRequest(
        method, "playlists/example/items", payload=payload, retry_http_status=False
    )
    try:
        assert await memory.transport.request(request) == {"ok": True}
        assert memory.wait.delays == [expected]
        first, replay = memory.http.requests
        assert first.method == replay.method == method
        assert first.url == replay.url
        assert first.headers["Authorization"] == replay.headers["Authorization"]
        assert first.content == replay.content
        assert memory.tokens[0].calls == [False, False]
    finally:
        await memory.transport.aclose()


async def test_single_app_rate_limit_waits_are_bounded() -> None:
    """Retain the final 429 after the configured retry budget is used."""
    throttle = ResponseSpec(429, headers={"Retry-After": "2"})
    memory = transport_memory([throttle], profile=RetryProfile(rate_limit_retries=3))
    try:
        with pytest.raises(SpotifyException) as caught:
            await memory.transport.request(SpotifyRequest("GET", "me"))
        assert caught.value.http_status == 429
        assert caught.value.headers["Retry-After"] == "2"
        assert memory.wait.delays == [2, 2, 2]
        assert len(memory.http.requests) == 4
    finally:
        await memory.transport.aclose()


@pytest.mark.parametrize("with_alternate", [False, True])
async def test_quota_exhaustion_never_starts_another_request(
    with_alternate: bool,
) -> None:
    """Leave Spotify's quota response intact without sleeping or changing apps."""
    tokens = (
        (TokenMemory(), TokenMemory("app5")) if with_alternate else (TokenMemory(),)
    )
    quota_body = json.dumps({"error": {"message": "Quota", "reason": "QUOTA_EXCEEDED"}})
    memory = transport_memory(
        [ResponseSpec(429, text=quota_body, headers={"Retry-After": "86400"})],
        tokens,
        profile=RetryProfile(rate_limit_retries=3),
    )
    try:
        with pytest.raises(SpotifyException) as caught:
            await memory.transport.request(SpotifyRequest("GET", "me"))
        assert caught.value.reason == "QUOTA_EXCEEDED"
        assert caught.value.headers["Retry-After"] == "86400"
        assert memory.wait.delays == []
        assert len(memory.http.requests) == 1
        assert memory.tokens[0].calls == [False]
    finally:
        await memory.transport.aclose()


@pytest.mark.parametrize("cancelled", [False, True])
async def test_job_cancellation_controls_rate_limited_replay(cancelled: bool) -> None:
    """Retry after the delay only when the job has not been cancelled."""
    memory = transport_memory(
        [ResponseSpec(429, headers={"Retry-After": "0"}), ResponseSpec(201)],
        profile=RetryProfile(rate_limit_retries=3),
    )
    cancellation = AsyncSignal()
    if cancelled:
        cancellation.set()
    binding = JOB_CANCELLATION.set(cancellation)
    try:
        request = SpotifyRequest("POST", "me/playlists")
        if cancelled:
            with pytest.raises(SpotifyException, match="429"):
                await memory.transport.request(request)
        else:
            await memory.transport.request(request)
        assert len(memory.http.requests) == (1 if cancelled else 2)
    finally:
        JOB_CANCELLATION.reset(binding)
        await memory.transport.aclose()
