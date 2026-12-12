"""Reconcile the recent end of Liked Songs against a local working copy."""

from dataclasses import dataclass
from dataclasses import field
from datetime import datetime

from spotify_manager.application.library_analysis_effects import AnalysisSession
from spotify_manager.application.library_analysis_effects import OffsetRead
from spotify_manager.models.your_library import YourLibraryTrack


_PAGE_SIZE = 50
_PAGE_BUDGET = 4


@dataclass
class _RecentTracks:
    known: set[str]
    additions: dict[str, YourLibraryTrack] = field(default_factory=dict)
    seen: set[str] = field(default_factory=set)
    offset: int = 0
    latest_row: datetime | None = None
    total: int | None = None

    def accept(self, session: AnalysisSession, page: object) -> bool | None:
        if not isinstance(page, dict) or not self._valid_page(page):
            return None
        rows = page["items"]
        added_before = len(self.additions)
        for row in rows:
            if not self._accept_row(session, row):
                return None
        self.offset += len(rows)
        self.total = page["total"]
        return not page["next"] or len(self.additions) == added_before

    def _valid_page(self, page: dict[str, object]) -> bool:
        rows, total, next_page = page.get("items"), page.get("total"), page.get("next")
        if not isinstance(rows, list) or type(total) is not int or "next" not in page:
            return False
        if page.get("offset") != self.offset or self.total not in (None, total):
            return False
        end = self.offset + len(rows)
        if next_page is None:
            return end == total
        return isinstance(next_page, str) and bool(next_page and rows) and end < total

    def _accept_row(self, session: AnalysisSession, row: object) -> bool:
        track = session.catalog.convert(row, "tracks")
        added_at = _row_timestamp(row)
        if not isinstance(track, YourLibraryTrack) or added_at is None:
            return False
        if track.spotify_id in self.seen or (
            self.latest_row is not None and added_at > self.latest_row
        ):
            return False
        self.latest_row = added_at
        self.seen.add(track.spotify_id)
        if track.spotify_id not in self.known:
            self.additions[track.spotify_id] = track
        return True


def _row_timestamp(row: object) -> datetime | None:
    value = row.get("added_at") if isinstance(row, dict) else None
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


async def refresh_liked_track_additions(session: AnalysisSession) -> bool:
    """Atomically add recent likes after a full known page or the library end.

    Args:
        session: Local mirror, Spotify paging, and retry resources.

    Returns:
        Whether the check finished within the page budget with reliable overlap.
        A false result leaves the previous copy available for a full rebuild.
    """
    path = session.paths.liked_tracks_total
    existing = await session.files.models(path, YourLibraryTrack)
    scan = _RecentTracks({track.spotify_id for track in existing})
    pages = session.catalog.offset("tracks", False)
    for _ in range(_PAGE_BUDGET):
        page = await _read_page(session, pages, scan.offset)
        complete = scan.accept(session, page)
        if complete is None:
            return False
        if complete:
            break
    else:
        return False
    session.check_cancel()
    if scan.additions or not path.is_file():
        await session.files.publish(path, [*existing, *scan.additions.values()])
    return True


async def _read_page(
    session: AnalysisSession, pages: OffsetRead, offset: int
) -> object:
    session.check_cancel()
    label = f"checking recent likes at offset {offset}"
    for attempt in session.request.attempts(label):
        async with attempt:
            return await pages.read(limit=_PAGE_SIZE, offset=offset)
    raise AssertionError("Retry scopes must include an attempt")
