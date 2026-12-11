"""Replay original journaled unfollows and queue-one promotions in effect order."""

from dataclasses import dataclass

from spotify_manager.application.artist_review_effects import LikedArtistCredits
from spotify_manager.application.artist_review_membership import MembershipAccess
from spotify_manager.application.artist_review_session import ReviewSession
from spotify_manager.domain.artist_review_selection import log_int as _log_int
from spotify_manager.domain.artist_review_selection import normalize_name
from spotify_manager.domain.artist_review_values import ArtistReviewError
from spotify_manager.domain.artist_review_values import PlaylistMembership
from spotify_manager.models.your_library import YourLibraryArtist


@dataclass(frozen=True)
class QueueMove:
    """Retain the original validated pending move fields and unvalidated extras.

    Args:
        source: Original source identity.
        target: Original destination identity.
        track_id: Original selected marker identity.
        track_uri: Original selected marker URI.
        source_uris: Original complete ordered removal candidates.
        raw: Original complete durable plan, including optional display fields.
    """

    source: str
    target: str
    track_id: str
    track_uri: str
    source_uris: list[str]
    raw: dict[str, object]


async def flush_unfollows(session: ReviewSession) -> None:
    """Reconcile absent artists before ordered forty-artist mutation batches.

    Args:
        session: Original current mutable invocation authority.
    """
    if not session.state.pending_unfollows:
        return
    current = {artist.spotify_id: artist for artist in session.artists}
    absent: list[str] = []
    pending: list[str] = []
    for identity in session.state.pending_unfollows:
        if identity in current:
            pending.append(identity)
        else:
            absent.append(identity)
    for identity in absent:
        await _reconcile_unfollow(session, identity)
    if pending:
        await _unfollow_verified(session, [current[identity] for identity in pending])


async def _unfollow_verified(
    session: ReviewSession, pending: list[YourLibraryArtist]
) -> None:
    live_credits = await session.spotify.liked_credits()
    allowed = []
    for artist in pending:
        if _has_live_like(artist, live_credits):
            await _keep_liked_artist(session, artist)
        else:
            allowed.append(artist)
    for start in range(0, len(allowed), 40):
        await _unfollow_batch(session, allowed[start : start + 40])


def _has_live_like(artist: YourLibraryArtist, live_credits: LikedArtistCredits) -> bool:
    return (
        artist.spotify_id in live_credits.ids
        or normalize_name(artist.name) in live_credits.names
    )


async def _keep_liked_artist(session: ReviewSession, artist: YourLibraryArtist) -> None:
    identity = artist.spotify_id
    await session.audit(
        "unfollow_cancelled_live_like", artist_id=identity, artist=artist.name
    )
    session.state.pending_unfollows.pop(identity)
    await session.state.persist()
    session.live_liked_artists.add(identity)
    session.interaction.output.echo(f"Kept: {artist.name} has a live liked track")


async def _reconcile_unfollow(session: ReviewSession, identity: str) -> None:
    plan = session.state.pending_unfollows[identity]
    item = YourLibraryArtist(
        name=str(plan.get("artist") or identity), uri=f"spotify:artist:{identity}"
    )
    await session.complete(
        item,
        _log_int(plan.get("liked_tracks", 0)),
        "auto_unfollow_reconciled",
        reason=plan.get("reason"),
    )


async def _unfollow_batch(
    session: ReviewSession, batch: list[YourLibraryArtist]
) -> None:
    await session.spotify.unfollow(
        [artist.uri for artist in batch],
        f"unfollowing {len(batch)} zero-liked artists",
    )
    removed = {artist.spotify_id for artist in batch}
    remaining = []
    for artist in session.artists:
        if artist.spotify_id not in removed:
            remaining.append(artist)
    session.artists = remaining
    await session.storage.save_artists(remaining)
    await session.storage.stats(len(remaining), len(batch))
    for artist in batch:
        await _complete_unfollow(session, artist)


async def _complete_unfollow(session: ReviewSession, artist: YourLibraryArtist) -> None:
    plan = session.state.pending_unfollows[artist.spotify_id]
    await session.complete(
        artist,
        _log_int(plan.get("liked_tracks", 0)),
        "auto_unfollow",
        reason=plan.get("reason"),
        ranked_tracks=plan.get("ranked_tracks", []),
    )
    session.interaction.output.echo(f"Auto-unfollowed: {artist.name}")


async def flush_moves(
    session: ReviewSession, authority: MembershipAccess | None = None
) -> None:
    """Finish original pending promotions without duplicate destination markers.

    Args:
        session: Original current mutable invocation authority.
        authority: Optional external compatibility authority; normally the session.

    Raises:
        ArtistReviewError: A pending move lacks an originally required field.
    """
    membership = session if authority is None else authority
    artists = {artist.spotify_id: artist for artist in session.artists}
    for identity, raw in list(session.state.pending_queue_moves.items()):
        move = _move_fields(identity, raw)
        item = artists.get(identity) or YourLibraryArtist(
            name=str(raw.get("artist") or identity), uri=f"spotify:artist:{identity}"
        )
        await _append_move_target(session, item, move, membership)
        removed = await _remove_move_source(session, item, move, membership)
        await _complete_move(session, item, move, removed)


def _move_fields(identity: str, raw: dict[str, object]) -> QueueMove:
    source = str(raw.get("source_playlist_id") or "").strip()
    target = str(raw.get("target_playlist_id") or "").strip()
    track_id = str(raw.get("selected_track_id") or "").strip()
    track_uri = str(raw.get("selected_track_uri") or "").strip()
    source_uris = _source_uris(raw.get("source_track_uris"))
    if not all((source, target, track_id, track_uri, source_uris)):
        raise ArtistReviewError(f"Incomplete pending queue move for artist {identity}.")
    return QueueMove(source, target, track_id, track_uri, source_uris, raw)


def _source_uris(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    uris = []
    for uri in raw:
        if str(uri).strip():
            uris.append(str(uri))
    return uris


async def _append_move_target(
    session: ReviewSession,
    item: YourLibraryArtist,
    move: QueueMove,
    membership: MembershipAccess,
) -> None:
    target = await membership.membership(move.target)
    if item.spotify_id in target.primary_artist_ids:
        return
    await session.spotify.append(
        move.target,
        move.track_uri,
        f"adding {item.name} to queue playlist {move.target}",
    )
    target.primary_artist_ids.add(item.spotify_id)
    target.track_ids.add(move.track_id)
    target.track_uris_by_primary_artist.setdefault(item.spotify_id, []).append(
        move.track_uri
    )


async def _remove_move_source(
    session: ReviewSession,
    item: YourLibraryArtist,
    move: QueueMove,
    membership: MembershipAccess,
) -> list[str]:
    source = await membership.membership(move.source)
    current = set(source.track_uris_by_primary_artist.get(item.spotify_id, []))
    removed = []
    for uri in move.source_uris:
        if uri in current:
            removed.append(uri)
    for start in range(0, len(removed), 100):
        await session.spotify.remove(
            move.source,
            removed[start : start + 100],
            f"removing {item.name} from queue playlist {move.source}",
        )
    _retain_source(source, item.spotify_id, removed)
    return removed


def _retain_source(
    source: PlaylistMembership, identity: str, removed: list[str]
) -> None:
    remaining = []
    for uri in source.track_uris_by_primary_artist.get(identity, []):
        if uri not in set(removed):
            remaining.append(uri)
    if remaining:
        source.track_uris_by_primary_artist[identity] = remaining
        return
    source.track_uris_by_primary_artist.pop(identity, None)
    source.primary_artist_ids.discard(identity)


async def _complete_move(
    session: ReviewSession, item: YourLibraryArtist, move: QueueMove, removed: list[str]
) -> None:
    await session.complete(
        item,
        _log_int(move.raw.get("liked_tracks", 0)),
        "queue_moved",
        source_playlist_id=move.source,
        playlist_id=move.target,
        removed_track_uris=removed,
        selected_track={
            "spotify_id": move.track_id,
            "uri": move.track_uri,
            "name": move.raw.get("selected_track_name"),
        },
        release=move.raw.get("release"),
    )
    session.interaction.output.echo(f"Moved: {item.name} from queue 1 to queue 2")
