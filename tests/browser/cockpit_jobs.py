"""Model a small set of synthetic jobs for the actual cockpit UI."""

from dataclasses import dataclass
from dataclasses import field
from typing import Literal

from fastapi import APIRouter
from fastapi import HTTPException
from fastapi import Query
from fastapi import Request

from spotify_manager.domain.annual_history import YearEntry
from spotify_manager.interfaces.http.models.analysis import AnalysisJobLog
from spotify_manager.interfaces.http.models.analysis import AnalysisJobResult
from spotify_manager.interfaces.http.models.analysis import AnalysisResourceProgress
from spotify_manager.interfaces.http.models.discography import DiscographyArtistResult
from spotify_manager.interfaces.http.models.discography import DiscographyChoiceRequest
from spotify_manager.interfaces.http.models.discography import DiscographyPendingChoice
from spotify_manager.interfaces.http.models.discography import DiscographyReleaseOption
from spotify_manager.interfaces.http.models.discovery import NewKidsChoiceRequest
from spotify_manager.interfaces.http.models.discovery import NewKidsPendingChoice
from spotify_manager.interfaces.http.models.discovery import NewKidsReleaseOption
from spotify_manager.interfaces.http.models.discovery import NewKidsTrackResult
from spotify_manager.interfaces.http.models.discovery import Queue3AnnualImportEntry
from spotify_manager.interfaces.http.models.discovery import Queue3ChoiceRequest
from spotify_manager.interfaces.http.models.discovery import (
    Queue3ComposerPlaylistOption,
)
from spotify_manager.interfaces.http.models.discovery import Queue3PendingChoice
from spotify_manager.interfaces.http.models.discovery import Queue3ReleaseOption
from spotify_manager.interfaces.http.models.discovery import Queue3TrackResult
from spotify_manager.interfaces.http.models.jobs import BlastJobResult
from spotify_manager.interfaces.http.models.palace import PalaceAlbumRefreshResult
from spotify_manager.interfaces.http.models.palace import PalaceAlbumSelectionResult
from spotify_manager.interfaces.http.models.queue import QueueArtistOption
from spotify_manager.interfaces.http.models.queue import QueueChoiceRequest
from spotify_manager.interfaces.http.models.queue import QueueFillResultEntry
from spotify_manager.interfaces.http.models.queue import QueueFlushResultEntry
from spotify_manager.interfaces.http.models.queue import QueuePendingChoice
from spotify_manager.interfaces.http.models.recommendations import (
    FoundArtSelectionResult,
)
from spotify_manager.interfaces.http.models.recommendations import SauvignonAlbumOption
from spotify_manager.interfaces.http.models.recommendations import (
    SauvignonChoiceRequest,
)
from spotify_manager.interfaces.http.models.recommendations import (
    SauvignonPendingChoice,
)
from spotify_manager.interfaces.http.models.recommendations import (
    SauvignonSelectionResult,
)
from spotify_manager.interfaces.http.models.releases import ReleaseCheckArtistOption
from spotify_manager.interfaces.http.models.releases import ReleaseCheckChoiceRequest
from spotify_manager.interfaces.http.models.releases import ReleaseCheckPendingChoice
from spotify_manager.interfaces.http.models.releases import ReleaseCheckResultEntry
from spotify_manager.interfaces.http.models.releases import ReleaseCheckStateSnapshot
from spotify_manager.interfaces.http.models.requeue import RequeueChoiceRequest
from spotify_manager.interfaces.http.models.requeue import RequeuePendingChoice
from spotify_manager.interfaces.http.models.slow_listening import (
    SlowListeningChoiceRequest,
)
from spotify_manager.interfaces.http.models.slow_listening import (
    SlowListeningPendingChoice,
)
from spotify_manager.interfaces.http.models.slow_listening import (
    SlowListeningReleaseOption,
)
from spotify_manager.interfaces.http.models.slow_listening import (
    SlowListeningTrackResult,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldArtistOption,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldChoiceRequest,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldPendingChoice,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldPreviousMode,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldRankingEntry,
)
from spotify_manager.interfaces.http.models.something_old import (
    SomethingOldReleaseOption,
)
from spotify_manager.interfaces.http.models.something_old import SomethingOldTrackResult
from spotify_manager.interfaces.http.models.track_matching import AlbumMatchOption
from spotify_manager.interfaces.http.models.track_matching import (
    TrackMatchChoiceRequest,
)
from spotify_manager.interfaces.http.models.track_matching import TrackMatchOption
from spotify_manager.interfaces.http.models.track_matching import (
    TrackMatchPendingChoice,
)
from spotify_manager.interfaces.http.models.wine import NewWineCellarTrackResult
from spotify_manager.interfaces.http.models.wine import NewWineChoiceRequest
from spotify_manager.interfaces.http.models.wine import NewWinePendingChoice
from spotify_manager.interfaces.http.models.wine import NewWineRefillResult
from spotify_manager.interfaces.http.models.wine import NewWineReleaseOption
from spotify_manager.interfaces.http.models.wine import NewWineTrackResult
from tests.browser.cockpit import flush_status


router = APIRouter(prefix="/commands")
MirrorResource = Literal["albums", "tracks", "artists"]
ACTIVE = {"running", "waiting"}
BLAST = "blast-from-the-past"
BLAST_ARTISTS = "blast-from-the-past-artists"
DAILY = "daily-mind-radio"
ANNUAL = "new-year"
FOUND_ART = "found-art"
DISCOGRAPHY = "plan-discographies"
RELEASE_CHECK = "check-new-releases"
NEW_KIDS = "flush-new-kids"
NEW_WINE = "flush-new-wine"
QUEUE_FILL = "fill-queue-from-lastfm"
QUEUE_FLUSH = "flush-queue"
QUEUE_2 = "flush-queue-2"
QUEUE_3 = "flush-queue-3"
SLOW_LISTENING = "flush-slow-listening"
SOMETHING_OLD = "something-old"
REQUEUE = "flush-requeue-for-a-dream"
PALACE = "fill-palace-of-memory"
SAUVIGNON = "fill-sauvignon-from-lastfm"
HISTORY = "update-scrobble-history"


@dataclass
class JobFixture:
    """Keep simulated jobs available to reload and cancel within one process."""

    mirrors: dict[str, AnalysisJobResult] = field(default_factory=dict)
    playlists: dict[str, list[BlastJobResult]] = field(default_factory=dict)


_jobs = JobFixture()


def reset_jobs() -> None:
    """Clear the sample job registry between tests."""
    global _jobs
    _jobs = JobFixture()


def _job_conflict(job_id: str, command: str) -> HTTPException:
    return HTTPException(409, {"job_id": job_id, "command": command})


@router.get("/check-new-releases-state")
async def release_snapshot(
    known_fingerprint: str | None = None,
) -> ReleaseCheckStateSnapshot:
    """Return the sample cursor or acknowledge an up-to-date cached copy.

    Args:
        known_fingerprint: Browser's revision, when it has a cached copy.

    Returns:
        The synthetic release state snapshot.
    """
    updated_at = "2024-10-31T08:23:00Z"
    fingerprint = "sample-release-check"
    state = {"updated_at": updated_at, "artist_mappings": {}}
    return ReleaseCheckStateSnapshot(
        updated_at=updated_at,
        fingerprint=fingerprint,
        state=state if known_fingerprint != fingerprint else None,
    )


@router.post("/refresh-library-mirrors/{resource}")
async def start_mirror(
    resource: MirrorResource, full_rebuild: bool = False
) -> AnalysisJobResult:
    """Start a sample mirror job with visible progress.

    Args:
        resource: Which cockpit source was selected.
        full_rebuild: Whether the operator selected Full.

    Returns:
        Pollable sample mirror job.

    Raises:
        HTTPException: The sample source already has a running job.
    """
    for previous in _jobs.mirrors.values():
        if previous.mirror_resource == resource and previous.status in ACTIVE:
            raise HTTPException(
                409,
                {
                    "message": "an analysis of this type is already running",
                    "job_id": previous.job_id,
                },
            )
    job_id = f"sample-mirror-{resource}-{len(_jobs.mirrors) + 1}"
    job = AnalysisJobResult(
        job_id=job_id,
        command="library_analysis",
        detail="Comparing sample Spotify library",
        status="running",
        mirror_resource=resource,
        full_rebuild=full_rebuild,
        resources={
            resource: AnalysisResourceProgress(
                completed=84, total=120, status="Running"
            )
        },
        logs=[
            AnalysisJobLog(
                sequence=1,
                timestamp="2024-10-31T08:23:00Z",
                message="Checked 84 of 120 sample records",
            )
        ],
    )
    _jobs.mirrors[job_id] = job
    return job


@router.get("/library-analysis-jobs")
async def active_mirrors() -> list[AnalysisJobResult]:
    """Return active mirror jobs for the reload path."""
    return [job for job in _jobs.mirrors.values() if job.status in ACTIVE]


@router.get("/library-analysis-jobs/{job_id}")
async def mirror_job(job_id: str) -> AnalysisJobResult:
    """Return the sample mirror job selected by the poller.

    Args:
        job_id: Identifier received at launch.

    Returns:
        Current job state.

    Raises:
        HTTPException: The sample job does not exist.
    """
    job = _jobs.mirrors.get(job_id)
    if job is None:
        raise HTTPException(404, "Unknown sample mirror job.")
    return job


@router.post("/library-analysis-jobs/{job_id}/cancel")
async def cancel_mirror(job_id: str) -> AnalysisJobResult:
    """Cancel the selected fixture mirror refresh.

    Args:
        job_id: Identifier of the active refresh.

    Returns:
        Cancelled job with its last reported progress.
    """
    job = await mirror_job(job_id)
    job.status = "cancelled"
    job.detail = "Sample library refresh cancelled"
    return job


def _store_playlist(route: str, job: BlastJobResult) -> BlastJobResult:
    history = _jobs.playlists.setdefault(route, [])
    current = history[-1] if history else None
    if current is not None and current.status in ACTIVE:
        raise _job_conflict(current.job_id, current.command)
    job.job_id = f"{job.job_id}-{len(history) + 1}"
    history.append(job)
    return job


def _blast_match(second: bool = False) -> TrackMatchPendingChoice:
    identifier = "sample-track-2" if second else "sample-track-1"
    track = "After the Signal" if second else "Clear Frequencies"
    return TrackMatchPendingChoice(
        request_id=f"match-{identifier}",
        scrobble=f"Vesper Static · {track}",
        candidates=[
            TrackMatchOption(
                spotify_id=identifier,
                track=track,
                artists=["Vesper Static"],
                album="Soft Relay",
                url=f"https://open.spotify.com/track/{identifier}",
            )
        ],
    )


@router.post(f"/{FOUND_ART}", status_code=202)
async def start_found_art(count: int, dry_run: bool) -> BlastJobResult:
    """Start a sample Discovery run with one pending Spotify match.

    Args:
        count: The requested number of recommendations.
        dry_run: Whether the cockpit requested a preview.

    Returns:
        The reconnectable sample Found Art job.

    Raises:
        HTTPException: Flush Mode blocks new starts.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks new Found Art runs.")
    return _store_playlist(
        FOUND_ART,
        BlastJobResult(
            job_id="sample-found-art",
            command="found_art",
            status="waiting",
            detail=f"Reviewing {count} sample recommendations",
            dry_run=dry_run,
            week_start="2024-10-28",
            candidate_count=count,
            track_match_pending_choice=_blast_match(),
        ),
    )


def _sample_album(spotify_id: str, name: str, kind: str) -> NewKidsReleaseOption:
    return NewKidsReleaseOption(
        spotify_id=spotify_id,
        name=name,
        release_type=kind,
        release_date="2024-10-25",
        total_tracks=8,
        popularity=42,
    )


def _start_album_sample(route: str, dry_run: bool) -> BlastJobResult:
    migration = route == NEW_KIDS
    pending = NewKidsPendingChoice(
        artist="Vesper Static",
        kind="release_plan" if migration else "release",
        request_id="sample-migration-plan" if migration else None,
        migration=migration,
        queue_album="Soft Relay",
        current_track="Clear Frequencies",
        releases=[
            _sample_album("sample-current", "Soft Relay", "Album"),
            _sample_album("sample-next", "Oblique Signals", "EP"),
            _sample_album("sample-single", "Radiant Static", "Single"),
        ],
    )
    return _store_playlist(
        route,
        BlastJobResult(
            job_id=f"sample-{route}",
            command=route.replace("-", "_"),
            status="waiting",
            detail="Review the sample releases",
            dry_run=dry_run,
            new_kids_pending_choice=pending,
        ),
    )


@router.post(f"/{NEW_KIDS}", status_code=202)
async def start_new_kids(dry_run: bool) -> BlastJobResult:
    """Start a synthetic New Kids migration.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        A job waiting for a release plan.

    Raises:
        HTTPException: The sample New Kids job is already active.
    """
    return _start_album_sample(NEW_KIDS, dry_run)


@router.post(f"/{QUEUE_2}", status_code=202)
async def start_queue_2(dry_run: bool) -> BlastJobResult:
    """Start a synthetic Queue 2 flush.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        A job waiting for a release choice.

    Raises:
        HTTPException: Flush Mode blocks the run or a job is already active.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks new Queue 2 runs.")
    return _start_album_sample(QUEUE_2, dry_run)


@router.post(f"/{NEW_KIDS}-jobs/{{job_id}}/choice")
async def choose_new_kids_plan(
    job_id: str, update: NewKidsChoiceRequest
) -> BlastJobResult:
    """Complete a synthetic New Kids run with the selected plan.

    Args:
        job_id: Identifier received at launch.
        update: The release selection and request identity.

    Returns:
        The completed job.

    Raises:
        HTTPException: The job or release plan is no longer available.
    """
    return await _choose_discovery_release(NEW_KIDS, job_id, update)


@router.post(f"/{QUEUE_2}-jobs/{{job_id}}/choice")
async def choose_queue_2_release(
    job_id: str, update: NewKidsChoiceRequest
) -> BlastJobResult:
    """Complete a synthetic Queue 2 run with the selected release.

    Args:
        job_id: Identifier received at launch.
        update: The release choice.

    Returns:
        The completed job.

    Raises:
        HTTPException: The job or choice is no longer available.
    """
    return await _choose_discovery_release(QUEUE_2, job_id, update)


async def _choose_discovery_release(
    route: str, job_id: str, update: NewKidsChoiceRequest
) -> BlastJobResult:
    job = await playlist_job(route, job_id)
    pending = job.new_kids_pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "Sample release choice is no longer current.")
    job.new_kids_pending_choice = None
    job.status = "completed"
    job.detail = "Sample release review finished"
    job.advanced = 1
    job.new_kids_results = [_sample_album_decision()]
    return job


def _sample_album_decision() -> NewKidsTrackResult:
    return NewKidsTrackResult(
        artist="Vesper Static",
        source_track="Clear Frequencies",
        source_release="Soft Relay",
        target_release="Oblique Signals",
        current_liked=True,
        consecutive_unliked=0,
        action="advanced",
        composer_playlist="Sample composer works",
        composer_position=6,
    )


def _queue_3_release_boundary() -> Queue3PendingChoice:
    return Queue3PendingChoice(
        kind="release",
        artist="Vesper Static",
        current_release=Queue3ReleaseOption(
            spotify_id="sample-current",
            name="Soft Relay",
            release_type="Album",
            release_date="2024-10-25",
            total_tracks=8,
        ),
        next_release=Queue3ReleaseOption(
            spotify_id="sample-next",
            name="Oblique Signals",
            release_type="EP",
            release_date="2024-10-31",
            total_tracks=5,
        ),
    )


@router.post(f"/{QUEUE_3}", status_code=202)
async def start_queue_3(dry_run: bool) -> BlastJobResult:
    """Start a synthetic Queue 3 run at an album boundary.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        A job with a sample release choice.

    Raises:
        HTTPException: Flush Mode blocks the run or a job is already active.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks new Queue 3 runs.")
    return _store_playlist(
        QUEUE_3,
        BlastJobResult(
            job_id="sample-queue-3",
            command="flush_queue_3",
            status="waiting",
            detail="Review the sample release boundary",
            dry_run=dry_run,
            processed=1,
            total=3,
            queue_3_pending_choice=_queue_3_release_boundary(),
        ),
    )


@router.post(f"/{QUEUE_3}-jobs/{{job_id}}/choice")
async def choose_queue_3(job_id: str, update: Queue3ChoiceRequest) -> BlastJobResult:
    """Handle a sample Queue 3 release or composer-playlist decision.

    Args:
        job_id: Identifier received at launch.
        update: The release, playlist, or quit choice.

    Returns:
        A job with its next decision or final result.

    Raises:
        HTTPException: The sample job or requested choice is unavailable.
    """
    job = await playlist_job(QUEUE_3, job_id)
    pending = job.queue_3_pending_choice
    if pending is None:
        raise HTTPException(409, "Sample Queue 3 job is no longer waiting.")
    if update.choice == "quit":
        job.status = "paused"
        job.detail = "Sample Queue 3 paused"
        job.queue_3_pending_choice = None
    elif pending.kind == "release" and update.choice == "advance":
        job.detail = "Choose a sample composer playlist"
        job.queue_3_pending_choice = _queue_3_composer_choice()
    elif any(playlist.spotify_id == update.choice for playlist in pending.playlists):
        _complete_queue_3(job)
    else:
        raise HTTPException(400, "Sample Queue 3 choice is not available.")
    return job


def _queue_3_composer_choice() -> Queue3PendingChoice:
    return Queue3PendingChoice(
        kind="composer_playlist",
        artist="Vesper Static",
        playlists=[
            Queue3ComposerPlaylistOption(
                spotify_id="sample-composer",
                name="Sample composer works",
                total_tracks=12,
            )
        ],
    )


def _complete_queue_3(job: BlastJobResult) -> None:
    job.status = "completed"
    job.detail = "Sample Queue 3 review finished"
    job.queue_3_pending_choice = None
    job.processed = 3
    job.advanced = 2
    job.queue_3_changed_releases = 1
    job.queue_3_results = [
        Queue3TrackResult(
            artist="Vesper Static",
            source_track="Clear Frequencies",
            source_release="Soft Relay",
            target_release="Oblique Signals",
            composer_playlist="Sample composer works",
            action="advanced",
        )
    ]
    job.queue_3_annual_import = [
        Queue3AnnualImportEntry(
            artist="Mode Atlas", track="Afterglow", source_year=2024, action="reviewed"
        )
    ]


@router.post(f"/{NEW_WINE}", status_code=202)
async def start_new_wine(
    dry_run: bool, no_discovery: bool, choose_album_endpoints: bool
) -> BlastJobResult:
    """Start a synthetic New Wine review.

    Args:
        dry_run: Whether the cockpit requested a preview.
        no_discovery: Whether to begin with the recovery-only sample.
        choose_album_endpoints: Whether to offer the endpoint decision first.

    Returns:
        A job with a sample album endpoint or release choice.

    Raises:
        HTTPException: A sample New Wine job is already active.
    """
    status = await flush_status()
    return _store_playlist(
        NEW_WINE,
        BlastJobResult(
            job_id="sample-new-wine",
            command="flush_new_wine",
            status="waiting",
            detail="Review the sample album",
            dry_run=dry_run,
            no_discovery=no_discovery or status.active,
            choose_album_endpoints=choose_album_endpoints,
            pending_choice=_sample_wine_first_choice(choose_album_endpoints),
        ),
    )


def _sample_wine_first_choice(choose_album_endpoints: bool) -> NewWinePendingChoice:
    if not choose_album_endpoints:
        return _sample_wine_release()
    return NewWinePendingChoice(
        kind="album_endpoint",
        artist="Vesper Static",
        source_track="Clear Frequencies",
        release="Soft Relay",
        track_position=3,
        total_tracks=8,
    )


def _sample_wine_release() -> NewWinePendingChoice:
    return NewWinePendingChoice(
        artist="Vesper Static",
        source_track="Clear Frequencies",
        terminal_release=True,
        releases=[
            NewWineReleaseOption(
                spotify_id="sample-next",
                name="Oblique Signals",
                release_type="EP",
                release_date="2024-10-25",
                total_tracks=5,
                primary_artist_name="Vesper Static",
            )
        ],
    )


def _sample_cellar_choice(second: bool = False) -> NewWinePendingChoice:
    return NewWinePendingChoice(
        kind="cellar_transfer",
        artist="Vesper Static",
        source_track="After the Signal" if second else "Clear Frequencies",
        release="Oblique Signals" if second else "Soft Relay",
        release_id="sample-next" if second else "sample-current",
        request_id="sample-cellar-2" if second else "sample-cellar-1",
        liked_tracks=3,
        saved_albums=2,
    )


@router.post(f"/{NEW_WINE}-jobs/{{job_id}}/choice")
async def choose_wine_release(
    job_id: str, update: NewWineChoiceRequest
) -> BlastJobResult:
    """Apply a sample choice to the currently displayed New Wine prompt.

    Args:
        job_id: Identifier received at launch.
        update: The decision and request identity observed by the cockpit.

    Returns:
        The next prompt or the terminal state.

    Raises:
        HTTPException: The job or requested choice is unavailable.
    """
    job = await playlist_job(NEW_WINE, job_id)
    pending = job.pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "Wine Cellar proposal changed")
    if update.choice == "quit":
        job.pending_choice = None
        job.status = "paused"
        job.detail = "Sample New Wine paused"
    elif pending.kind == "album_endpoint" and update.choice in {
        "cutoff",
        "continue",
        "skip",
    }:
        job.pending_choice = _sample_wine_release()
    elif pending.kind == "release" and update.choice in {
        "sample-next",
        "finish",
        "drop",
        "skip",
    }:
        job.pending_choice = _sample_cellar_choice()
    elif update.choice == "skip" and pending.request_id == "sample-cellar-1":
        job.pending_choice = _sample_cellar_choice(second=True)
    elif pending.kind == "cellar_transfer" and update.choice in {"accept", "skip"}:
        _complete_wine_sample(job)
    else:
        raise HTTPException(400, "Sample New Wine choice is unavailable.")
    return job


def _complete_wine_sample(job: BlastJobResult) -> None:
    job.status = "completed"
    job.detail = "Sample New Wine review finished"
    job.pending_choice = None
    job.advanced = 1
    job.new_wine_results = [_sample_wine_result()]
    job.new_wine_refill = _sample_wine_refill(job.no_discovery)
    job.no_discovery = False


def _sample_wine_result() -> NewWineTrackResult:
    return NewWineTrackResult(
        artist="Vesper Static",
        source_track="Clear Frequencies",
        release="Soft Relay",
        release_type="Album",
        current_liked=True,
        consecutive_unliked=0,
        action="advanced",
        advance_reason="next_liked_track",
        continuation_release="Oblique Signals",
        continuation_track="After the Signal",
    )


def _sample_wine_refill(fallback: bool) -> NewWineRefillResult:
    return NewWineRefillResult(
        target_size=10,
        before=7,
        after=10,
        added=3,
        removed_from_cellar=1,
        ineligible=2,
        no_discovery=False,
        discovery_fallback=fallback,
        results=[
            NewWineCellarTrackResult(
                artist="Vesper Static", source_track="After the Signal", action="added"
            )
        ],
    )


def _sample_slow_release(spotify_id: str, name: str) -> SlowListeningReleaseOption:
    return SlowListeningReleaseOption(
        spotify_id=spotify_id,
        name=name,
        release_type="Album",
        release_date="2024-10-25",
        total_tracks=8,
        saved=True,
        plain=True,
    )


@router.post(f"/{SLOW_LISTENING}", status_code=202)
async def start_slow_listening(dry_run: bool) -> BlastJobResult:
    """Start a synthetic Slow Listening review with tied release dates.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        A job with a sample release order.

    Raises:
        HTTPException: A sample Slow Listening job is already active.
    """
    return _store_playlist(
        SLOW_LISTENING,
        BlastJobResult(
            job_id="sample-slow-listening",
            command="flush_slow_listening",
            status="waiting",
            detail="Review the sample release order",
            dry_run=dry_run,
            slow_listening_pending_choice=SlowListeningPendingChoice(
                kind="release_order",
                artist="Vesper Static",
                release_date="2024-10-25",
                releases=[
                    _sample_slow_release("sample-soft-relay", "Soft Relay"),
                    _sample_slow_release("sample-oblique", "Oblique Signals"),
                ],
                request_id="sample-slow-order",
            ),
        ),
    )


def _propose_slow_album(
    pending: SlowListeningPendingChoice, order: list[str]
) -> SlowListeningPendingChoice:
    offered = {release.spotify_id: release for release in pending.releases}
    if len(order) != len(offered) or set(order) != set(offered):
        raise HTTPException(400, "Sample order must include each release exactly once.")
    release = offered[order[0]]
    return SlowListeningPendingChoice(
        kind="release",
        artist=pending.artist,
        target_track="After the Signal",
        target_release=release.name,
        releases=[release],
        request_id="sample-slow-album",
    )


def _sample_slow_track(artist: str) -> SlowListeningPendingChoice:
    return SlowListeningPendingChoice(
        kind="track",
        artist=artist,
        source_track="Clear Frequencies",
        target_track="Radiant Static",
        target_release="Soft Relay",
        request_id="sample-slow-track",
    )


def _finish_slow_sample(job: BlastJobResult) -> None:
    job.status = "completed"
    job.detail = "Sample Slow Listening review finished"
    job.slow_listening_pending_choice = None
    job.advanced = 1
    job.completed_artists = 1
    job.slow_listening_results.append(_sample_slow_result())


def _sample_slow_result(skipped_album: str | None = None) -> SlowListeningTrackResult:
    if skipped_album is not None:
        return SlowListeningTrackResult(
            artist="Vesper Static",
            source_track="Clear Frequencies",
            source_release="Soft Relay",
            action="skipped",
            skipped_albums=[skipped_album],
        )
    return SlowListeningTrackResult(
        artist="Vesper Static",
        source_track="Clear Frequencies",
        source_release="Soft Relay",
        target_track="Radiant Static",
        target_release="Soft Relay",
        action="advanced",
    )


def _update_slow_sample(
    job: BlastJobResult,
    pending: SlowListeningPendingChoice,
    update: SlowListeningChoiceRequest,
) -> None:
    if pending.kind == "release_order" and update.choice == "order":
        job.detail = "Review the next sample album"
        job.slow_listening_pending_choice = _propose_slow_album(pending, update.order)
    elif pending.kind == "release" and update.choice in {"skip", "skip_album"}:
        if update.choice == "skip_album" and pending.target_release:
            result = _sample_slow_result(pending.target_release)
            job.slow_listening_results.append(result)
        job.detail = "Review the next sample track"
        job.slow_listening_pending_choice = _sample_slow_track(pending.artist)
    elif pending.kind in {"release", "track"} and update.choice == "advance":
        job.detail = "Sample artist review is complete"
        job.slow_listening_pending_choice = SlowListeningPendingChoice(
            kind="completion", artist=pending.artist, request_id="sample-slow-complete"
        )
    elif pending.kind == "completion" and update.choice == "continue":
        _finish_slow_sample(job)
    elif pending.kind in {"release", "track"} and update.choice == "quit":
        job.status = "paused"
        job.detail = "Sample Slow Listening paused"
        job.slow_listening_pending_choice = None
    else:
        raise HTTPException(400, "Sample Slow Listening choice is not available.")


@router.post(f"/{SLOW_LISTENING}-jobs/{{job_id}}/choice")
async def choose_slow_listening(
    job_id: str, update: SlowListeningChoiceRequest
) -> BlastJobResult:
    """Apply a sample choice to the current Slow Listening decision.

    Args:
        job_id: Identifier received at launch.
        update: The decision, its request ID, and any submitted release order.

    Returns:
        The next prompt or the terminal state.

    Raises:
        HTTPException: The sample job or requested choice is unavailable.
    """
    job = await playlist_job(SLOW_LISTENING, job_id)
    pending = job.slow_listening_pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "Slow Listening choice is no longer current")
    _update_slow_sample(job, pending, update)
    return job


@router.post(f"/{SOMETHING_OLD}", status_code=202)
async def start_something_old(dry_run: bool) -> BlastJobResult:
    """Start a synthetic Something Old artist review.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        A job with a sample Spotify artist choice.

    Raises:
        HTTPException: A sample Something Old job is already active.
    """
    ranking = SomethingOldRankingEntry(
        artist="Vesper Static", scrobbles=120, average_scrobble_date="2017-05-04"
    )
    return _store_playlist(
        SOMETHING_OLD,
        BlastJobResult(
            job_id="sample-something-old",
            command="something_old",
            status="waiting",
            detail="Review the sample artist match",
            dry_run=dry_run,
            something_old_ranking=[ranking],
            something_old_pending_choice=_sample_old_choice("artist"),
        ),
    )


def _sample_old_choice(
    kind: Literal["artist", "mode", "album"],
) -> SomethingOldPendingChoice:
    choice = SomethingOldPendingChoice(
        kind=kind,
        artist="Vesper Static",
        scrobbles=120,
        average_scrobble_date="2017-05-04",
    )
    if kind == "artist":
        choice.artist_candidates = [
            SomethingOldArtistOption(
                spotify_id="sample-old-artist",
                name="Vesper Static",
                popularity=42,
                followers=15,
            )
        ]
    elif kind == "mode":
        choice.previous_choice_summary = "Previously chose the album Soft Relay"
        choice.previous_modes = [
            SomethingOldPreviousMode(
                mode="album", count=2, label="Used twice · Soft Relay"
            )
        ]
    else:
        choice.releases = [
            SomethingOldReleaseOption(
                spotify_id="sample-old-album",
                name="Soft Relay",
                release_type="Album",
                release_date="2017-04-21",
                total_tracks=8,
                saved=True,
                plain=True,
            )
        ]
    return choice


def _complete_old_sample(job: BlastJobResult, selected: bool = True) -> None:
    mode = job.something_old_mode
    sources = {
        "album": "Album",
        "lastfm_top_tracks": "Last.fm top tracks",
        "spotify_top_tracks": "Spotify popular tracks",
    }
    job.status = "completed"
    job.detail = "Sample Something Old review finished"
    job.something_old_action = "preview" if job.dry_run else "added"
    job.something_old_pending_choice = None
    job.track_match_pending_choice = None
    job.history_scrobbles = 400
    job.live_scrobbles_added = 4
    if selected and mode is not None and mode in sources:
        job.something_old_tracks = [
            SomethingOldTrackResult(
                spotify_id="sample-track-1",
                track="Clear Frequencies",
                album="Soft Relay",
                artists=["Vesper Static"],
                source=sources[mode],
                lastfm_scrobbles=19 if mode == "lastfm_top_tracks" else None,
            )
        ]


def _choose_old_mode(job: BlastJobResult, mode: str) -> None:
    job.something_old_mode = mode
    if mode == "album":
        job.detail = "Review the sample studio release"
        job.something_old_pending_choice = _sample_old_choice("album")
    elif mode == "lastfm_top_tracks":
        job.detail = "Review the sample Spotify track match"
        job.something_old_pending_choice = None
        job.track_match_pending_choice = _blast_match()
    else:
        _complete_old_sample(job)


@router.post(f"/{SOMETHING_OLD}-jobs/{{job_id}}/choice")
async def choose_something_old(
    job_id: str, update: SomethingOldChoiceRequest
) -> BlastJobResult:
    """Apply a sample choice to the current artist, mode, or release prompt.

    Args:
        job_id: Identifier received at launch.
        update: The choice offered by the sample job.

    Returns:
        The next prompt or the terminal state.

    Raises:
        HTTPException: The sample job or requested choice is unavailable.
    """
    job = await playlist_job(SOMETHING_OLD, job_id)
    pending = job.something_old_pending_choice
    if not pending or job.status != "waiting":
        raise HTTPException(409, "Sample Something Old job is no longer waiting.")
    if update.choice == "quit":
        job.status = "cancelled"
        job.detail = "Sample Something Old stopped"
        job.something_old_pending_choice = None
    elif pending.kind == "artist" and update.choice == "sample-old-artist":
        job.detail = "Choose what the sample run should add"
        job.something_old_pending_choice = _sample_old_choice("mode")
    elif pending.kind == "mode" and update.choice in {
        "album",
        "lastfm_top_tracks",
        "spotify_top_tracks",
    }:
        _choose_old_mode(job, update.choice)
    elif pending.kind == "album" and update.choice == "sample-old-album":
        _complete_old_sample(job)
    else:
        raise HTTPException(400, "Sample Something Old choice is not available.")
    return job


@router.post(f"/{SOMETHING_OLD}-jobs/{{job_id}}/match")
async def match_something_old(
    job_id: str, update: TrackMatchChoiceRequest
) -> BlastJobResult:
    """Resolve the current sample Last.fm track against its Spotify match.

    Args:
        job_id: Identifier received at launch.
        update: Request identity and selected Spotify match or empty choice.

    Returns:
        The terminal sample selection.

    Raises:
        HTTPException: The match request or selected candidate is unavailable.
    """
    job = await playlist_job(SOMETHING_OLD, job_id)
    pending = job.track_match_pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "That sample Something Old match is no longer active.")
    if update.choice not in {"", pending.candidates[0].spotify_id}:
        raise HTTPException(422, "Unknown sample Something Old track.")
    _complete_old_sample(job, bool(update.choice))
    return job


@router.post(f"/{BLAST}")
async def start_blast(
    dry_run: bool, count: int | None = None, max_playlist_length: int | None = None
) -> BlastJobResult:
    """Simulate a Blast launch using the cockpit's Count or Cap inputs.

    Args:
        dry_run: Whether the cockpit requested a preview.
        count: Explicit requested track count.
        max_playlist_length: Alternative playlist cap.

    Returns:
        The active sample job.
    """
    target = f"cap of {max_playlist_length}" if count is None else f"{count} tracks"
    return _store_playlist(
        BLAST,
        BlastJobResult(
            job_id="sample-blast",
            dry_run=dry_run,
            status="running" if dry_run else "waiting",
            detail=f"Reviewing sample listening history for {target}",
            track_match_pending_choice=None if dry_run else _blast_match(),
        ),
    )


@router.post(f"/{BLAST_ARTISTS}")
async def start_blast_artists(dry_run: bool) -> BlastJobResult:
    """Start an independent sample dormant-artist job.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        The pollable sample dormant-artist job.
    """
    return _store_playlist(
        BLAST_ARTISTS,
        BlastJobResult(
            job_id="sample-blast-artists",
            command="blast_from_the_past_artists",
            status="running",
            detail="Reviewing sample dormant artists",
            dry_run=dry_run,
        ),
    )


@router.post(f"/{DAILY}")
async def start_daily(dry_run: bool) -> BlastJobResult:
    """Start a sample anniversary job with dates to display after reload.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        The pollable sample job with its anniversary dates.
    """
    return _store_playlist(
        DAILY,
        BlastJobResult(
            job_id="sample-daily",
            command="daily_mind_radio",
            status="running",
            detail="Reviewing sample anniversaries",
            dry_run=dry_run,
            target_dates=["2023-10-31", "2022-10-31"],
            missing_dates=["2022-10-31"],
        ),
    )


def _annual_plan(dropped: bool) -> dict[str, object]:
    artist = "Vesper Static"
    album: YearEntry = {"artist": artist, "name": "Soft Relay", "scrobbles": 18}
    if dropped:
        album["dropped"] = True
    else:
        album["uri"] = "spotify:track:sample-album-marker"
    return {
        "year": 2024,
        "plan": {
            "tracks": [
                {
                    "artist": artist,
                    "name": "Clear Frequencies",
                    "scrobbles": 12,
                    "uri": "spotify:track:sample-track-marker",
                }
            ],
            "albums": [album],
            "artists": [{"artist": artist, "name": artist, "scrobbles": 24}],
        },
    }


def _annual_match() -> TrackMatchPendingChoice:
    return TrackMatchPendingChoice(
        request_id="sample-annual-album",
        scrobble="Vesper Static · Soft Relay",
        kind="album",
        candidates=[],
        albums=[
            AlbumMatchOption(
                spotify_id="sample-annual-release",
                album="Soft Relay",
                artists=["Vesper Static"],
                release_type="album",
                release_date="2020",
                url="https://open.spotify.com/album/sample-annual-release",
            )
        ],
    )


@router.post(f"/{ANNUAL}")
async def start_annual(dry_run: bool) -> BlastJobResult:
    """Start a sample annual run waiting on an unresolved album.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        The reconnectable sample annual job.
    """
    return _store_playlist(
        ANNUAL,
        BlastJobResult(
            job_id="sample-annual",
            command="new_year",
            status="waiting",
            detail="Reviewing an annual album match",
            dry_run=dry_run,
            track_match_pending_choice=_annual_match(),
            logs=[
                AnalysisJobLog(
                    sequence=1,
                    timestamp="2025-01-01T09:00:00Z",
                    message="Prepared sample rankings for 2024",
                )
            ],
        ),
    )


def _successor(second: bool = False) -> RequeuePendingChoice:
    return RequeuePendingChoice(
        request_id="sample-choice-2" if second else "sample-choice-1",
        artist="Vesper Static",
        source_track="Last Light",
        source_release="Soft Relay",
        release_id="sample-release-2" if second else "sample-release-1",
        release_name="Only a Receiver" if second else "Rooms Without Windows",
        release_type="album",
        release_date="2016" if second else "2012",
        total_tracks=7 if second else 9,
    )


@router.post(f"/{REQUEUE}")
async def start_requeue(dry_run: bool) -> BlastJobResult:
    """Offer the first sample successor album for review.

    Args:
        dry_run: Whether the cockpit requested a preview.

    Returns:
        The sample job waiting for a choice.
    """
    return _store_playlist(
        REQUEUE,
        BlastJobResult(
            job_id="sample-requeue",
            command="flush_requeue_for_a_dream",
            dry_run=dry_run,
            status="waiting",
            detail="Awaiting an album choice",
            requeue_pending_choice=_successor(),
        ),
    )


@router.post(f"/{PALACE}", status_code=202)
async def start_palace(
    dry_run: bool = True,
    alphabetical_start: str | None = None,
    set_alphabetical_cursor: int | None = Query(default=None, ge=1),
) -> BlastJobResult:
    """Start a sample Palace fill or cursor-only change.

    Args:
        dry_run: Whether to preview the fill.
        alphabetical_start: An optional run-only starting album or position.
        set_alphabetical_cursor: A one-based position for the cursor-only action.

    Returns:
        A job with an album match or the completed cursor result.

    Raises:
        HTTPException: The sample options conflict or a Palace job is active.
    """
    if set_alphabetical_cursor is None:
        return _store_playlist(PALACE, _sample_palace_fill(dry_run, alphabetical_start))
    if dry_run or alphabetical_start:
        raise HTTPException(400, "The cursor-only action has conflicting options.")
    return _store_playlist(PALACE, _sample_palace_cursor(set_alphabetical_cursor))


def _sample_palace_cursor(position: int) -> BlastJobResult:
    return BlastJobResult(
        job_id="sample-palace",
        command="fill_palace_of_memory",
        status="completed",
        detail="Sample Palace cursor updated",
        palace_cursor_only=True,
        palace_alphabetical_reference=str(position),
        palace_alphabetical_next_index=position - 1,
        palace_next_album_artist="Vesper Static",
        palace_next_album="Soft Relay",
    )


def _sample_palace_fill(dry_run: bool, reference: str | None) -> BlastJobResult:
    return BlastJobResult(
        job_id="sample-palace",
        command="fill_palace_of_memory",
        status="waiting",
        detail="Review the sample Palace album match",
        dry_run=dry_run,
        palace_alphabetical_reference=reference,
        palace_alphabetical_cursor_overridden=bool(reference),
        palace_album_refresh=PalaceAlbumRefreshResult(
            previous=80, current=81, added=1, removed=0, skipped=0, persisted=False
        ),
        track_match_pending_choice=_sample_palace_match(),
    )


def _sample_palace_match() -> TrackMatchPendingChoice:
    match = _annual_match()
    match.request_id = "sample-palace-album"
    match.albums[0].spotify_id = "sample-palace-release"
    match.albums[0].url = "https://open.spotify.com/album/sample-palace-release"
    return match


@router.post(f"/{PALACE}-jobs/{{job_id}}/match")
async def match_palace(job_id: str, update: TrackMatchChoiceRequest) -> BlastJobResult:
    """Apply the exact sample Spotify album choice.

    Args:
        job_id: Identifier received at launch.
        update: The observed request ID and selected album or empty choice.

    Returns:
        The completed sample Palace result.

    Raises:
        HTTPException: The sample match has changed or the selection is unknown.
    """
    job = await playlist_job(PALACE, job_id)
    pending = job.track_match_pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "That sample Palace match is no longer active.")
    if update.choice not in {"", pending.albums[0].spotify_id}:
        raise HTTPException(422, "Unknown sample Palace album.")
    _finish_sample_palace(job, selected=bool(update.choice))
    return job


def _finish_sample_palace(job: BlastJobResult, *, selected: bool) -> None:
    job.status = "completed"
    job.detail = "Sample Palace review finished"
    job.track_match_pending_choice = None
    job.palace_alphabetical_start_index = 2
    job.palace_alphabetical_next_index = 3
    job.playlist_length_before = 8
    job.playlist_length_after = 8 + int(selected)
    job.palace_results = [
        PalaceAlbumSelectionResult(
            source="history",
            selected_date="2017-05-04",
            history_position=1,
            albums_on_date=2,
            artist="Vesper Static",
            album="Soft Relay",
            spotify_album="Soft Relay" if selected else None,
            first_track="Clear Frequencies" if selected else None,
            action="added" if selected else "no match",
        )
    ]


@router.post(f"/{SAUVIGNON}", status_code=202)
async def start_sauvignon(dry_run: bool) -> BlastJobResult:
    """Start a sample Sauvignon discovery with a Spotify album match.

    Args:
        dry_run: Whether to preview the proposed album marker.

    Returns:
        A job with a sample album to match.

    Raises:
        HTTPException: Flush Mode blocks the run or a job is already active.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks new Sauvignon runs.")
    match = _annual_match()
    match.request_id = "sample-sauvignon-match"
    match.albums[0].spotify_id = "sample-sauvignon-match-album"
    match.albums[0].url = "https://open.spotify.com/album/sample-sauvignon-match-album"
    return _store_playlist(
        SAUVIGNON,
        BlastJobResult(
            job_id="sample-sauvignon",
            command="fill_sauvignon_from_lastfm",
            status="waiting",
            detail="Review the sample Sauvignon album match",
            dry_run=dry_run,
            week_start="2024-10-28",
            history_scrobbles=70,
            sauvignon_history_albums=16,
            sauvignon_seed_count=3,
            sauvignon_track_candidate_count=7,
            sauvignon_album_candidate_count=2,
            track_match_pending_choice=match,
        ),
    )


def _sample_sauvignon_edition(
    spotify_id: str, name: str, total: int
) -> SauvignonAlbumOption:
    return SauvignonAlbumOption(
        spotify_id=spotify_id,
        artist="Vesper Static",
        album=name,
        release_type="album",
        release_date="2020",
        total_tracks=total,
    )


def _sample_sauvignon_choice() -> SauvignonPendingChoice:
    return SauvignonPendingChoice(
        artist="Vesper Static",
        album="Soft Relay",
        score=0.82,
        best_match=0.94,
        base_rank=2,
        weekly_rank=0.83,
        supporting_tracks=["Clear Frequencies"],
        options=[
            _sample_sauvignon_edition("sample-sauvignon-original", "Soft Relay", 8),
            _sample_sauvignon_edition(
                "sample-sauvignon-expanded", "Soft Relay Expanded", 12
            ),
        ],
    )


@router.post(f"/{SAUVIGNON}-jobs/{{job_id}}/match")
async def match_sauvignon(
    job_id: str, update: TrackMatchChoiceRequest
) -> BlastJobResult:
    """Resolve the current sample Spotify match before reviewing editions.

    Args:
        job_id: Identifier received at launch.
        update: The observed request ID and selected album or empty choice.

    Returns:
        The next sample edition choice or a completed job.

    Raises:
        HTTPException: The sample match has changed or the selection is unknown.
    """
    job = await playlist_job(SAUVIGNON, job_id)
    pending = job.track_match_pending_choice
    if not pending or pending.request_id != update.request_id:
        raise HTTPException(409, "That sample Sauvignon match is no longer active.")
    if update.choice not in {"", pending.albums[0].spotify_id}:
        raise HTTPException(422, "Unknown sample Sauvignon album.")
    job.track_match_pending_choice = None
    if update.choice:
        job.detail = "Review the sample Sauvignon editions"
        job.sauvignon_pending_choice = _sample_sauvignon_choice()
    else:
        _complete_sauvignon_sample(job, None)
    return job


@router.post(f"/{SAUVIGNON}-jobs/{{job_id}}/choice")
async def choose_sauvignon(
    job_id: str, update: SauvignonChoiceRequest
) -> BlastJobResult:
    """Apply the sample Sauvignon edition, skip, or quit choice.

    Args:
        job_id: Identifier received at launch.
        update: The sample edition decision.

    Returns:
        The sample result for the chosen edition.

    Raises:
        HTTPException: The sample job or requested edition is unavailable.
    """
    job = await playlist_job(SAUVIGNON, job_id)
    pending = job.sauvignon_pending_choice
    if pending is None:
        raise HTTPException(409, "That sample Sauvignon edition is no longer active.")
    options = {edition.spotify_id: edition for edition in pending.options}
    if update.choice not in {"__skip__", "__quit__", *options}:
        raise HTTPException(400, "Unknown sample Sauvignon edition.")
    _complete_sauvignon_sample(job, options.get(update.choice))
    if update.choice == "__quit__":
        job.status = "paused"
        job.detail = "Sample Sauvignon review stopped"
    return job


def _complete_sauvignon_sample(
    job: BlastJobResult, edition: SauvignonAlbumOption | None
) -> None:
    job.status = "completed"
    job.detail = "Sample Sauvignon review finished"
    job.sauvignon_pending_choice = None
    job.added = int(edition is not None)
    job.playlist_length_before = 8
    job.playlist_length_after = 8 + job.added
    if edition is not None:
        job.sauvignon_results = [
            SauvignonSelectionResult(
                artist=edition.artist,
                album="Soft Relay",
                score=0.82,
                best_match=0.94,
                supporting_tracks=["Clear Frequencies"],
                base_rank=2,
                weekly_rank=0.83,
                spotify_album=edition.album,
                spotify_album_id=edition.spotify_id,
                release_type=edition.release_type,
                release_date=edition.release_date,
                first_track="Clear Frequencies",
                action="added",
            )
        ]


@router.post(f"/{HISTORY}")
async def start_history(
    request: Request, dry_run: bool, full_rebuild: bool
) -> BlastJobResult:
    """Simulate a history refresh against a fixed offline export.

    Args:
        request: Provides the count in this process's published fixture.
        dry_run: Whether the cockpit requested a preview.
        full_rebuild: Whether the operator selected Full.

    Returns:
        A completed Recent refresh or an active Full refresh.

    Raises:
        HTTPException: A sample refresh is already active.
    """
    return _store_playlist(
        HISTORY,
        BlastJobResult(
            job_id="sample-history",
            command="update_scrobble_history",
            status="running" if full_rebuild else "completed",
            detail=(
                "Rebuilding sample scrobble history"
                if full_rebuild
                else "Sample history refreshed"
            ),
            dry_run=dry_run,
            history_full_rebuild=full_rebuild,
            history_scrobbles=request.app.state.history_count,
            history_export_scrobbles=request.app.state.history_count,
        ),
    )


def _store_queue_job(route: str, job: BlastJobResult) -> BlastJobResult:
    other_route = QUEUE_FLUSH if route == QUEUE_FILL else QUEUE_FILL
    for existing in _jobs.playlists.get(other_route, []):
        if existing.status in ACTIVE:
            raise _job_conflict(existing.job_id, existing.command)
    return _store_playlist(route, job)


@router.post(f"/{QUEUE_FILL}")
async def start_queue_fill(
    dry_run: bool = True,
    count: int | None = None,
    max_playlist_length: int | None = None,
) -> BlastJobResult:
    """Create a sample recommendation awaiting a Spotify artist.

    Args:
        dry_run: Whether to preview the fill.
        count: Requested number of artists in Count mode.
        max_playlist_length: Target playlist length in Cap mode.

    Returns:
        The pending sample job with the submitted fill target.

    Raises:
        HTTPException: Flush Mode or an active Queue job blocks the launch.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks sample Queue starts.")
    artist = QueueArtistOption(
        spotify_id="sample-queue-artist", name="Vesper Static", exact_name=True
    )
    return _store_queue_job(
        QUEUE_FILL,
        BlastJobResult(
            job_id="sample-queue-fill",
            command="fill_queue_from_lastfm",
            status="waiting",
            detail="Reviewing sample Queue recommendations",
            dry_run=dry_run,
            requested_count=count,
            queue_max_playlist_length=max_playlist_length,
            week_start="2024-10-28",
            history_scrobbles=42,
            queue_history_artists=8,
            queue_seed_count=3,
            candidate_count=1,
            queue_pending_choice=QueuePendingChoice(
                artist=artist.name,
                base_rank=1,
                score=0.82,
                supporting_seeds=["Soft Relay"],
                candidates=[artist],
            ),
        ),
    )


@router.post(f"/{QUEUE_FLUSH}")
async def start_queue_flush(dry_run: bool = True) -> BlastJobResult:
    """Preview a sample Queue transition or leave a live run ready to stop.

    Args:
        dry_run: Whether to return a completed preview.

    Returns:
        A completed sample preview or a running sample flush.

    Raises:
        HTTPException: Flush Mode or an active Queue job blocks the launch.
    """
    if (await flush_status()).active:
        raise HTTPException(409, "Flush Mode blocks sample Queue starts.")
    job = BlastJobResult(
        job_id="sample-queue-flush",
        command="flush_queue",
        status="running",
        detail="Advancing the sample Queue",
        dry_run=dry_run,
        processed=0,
        total=1,
        playlist_length_before=8,
        playlist_length_after=8,
    )
    if dry_run:
        job.status = "completed"
        job.detail = "Sample Queue flush preview finished"
        job.processed = 1
        job.queue_flush_results = [_sample_queue_transition()]
    return _store_queue_job(QUEUE_FLUSH, job)


def _sample_queue_transition() -> QueueFlushResultEntry:
    return QueueFlushResultEntry(
        artist="Vesper Static",
        source_track="Clear Frequencies",
        action="would advance",
        top_tracks=10,
        top_liked_tracks=3,
        total_liked_tracks=5,
        target_track="After the Signal",
        target_release="Soft Relay",
    )


@router.post(f"/{QUEUE_FILL}-jobs/{{job_id}}/choice")
async def choose_queue_artist(
    job_id: str, update: QueueChoiceRequest
) -> BlastJobResult:
    """Accept an artist search, mapping, skip, or quit for the active job.

    Args:
        job_id: Identifier of the active sample fill.
        update: The original Queue choice payload.

    Returns:
        The pending choice or the final sample result.

    Raises:
        HTTPException: The choice is stale or outside the fixture.
    """
    job = await playlist_job(QUEUE_FILL, job_id)
    if job.queue_pending_choice is None:
        raise HTTPException(409, "That sample artist mapping is no longer active.")
    if update.choice.startswith("search:"):
        job.detail = "Found the same sample Spotify artist"
        return job
    if update.choice not in {"skip", "quit", "sample-queue-artist"}:
        raise HTTPException(422, "Unknown sample Queue decision.")
    _finish_queue_choice(job, update.choice)
    return job


def _finish_queue_choice(job: BlastJobResult, decision: str) -> None:
    job.queue_pending_choice = None
    job.status = "paused" if decision == "quit" else "completed"
    job.detail = (
        "Sample Queue fill paused"
        if decision == "quit"
        else "Sample Queue fill finished"
    )
    if decision != "sample-queue-artist":
        return
    job.added = 1
    job.playlist_length_before = 8
    job.playlist_length_after = 9
    job.queue_fill_results = [
        QueueFillResultEntry(
            lastfm_artist="Vesper Static",
            spotify_artist="Vesper Static",
            track="Clear Frequencies",
            score=0.82,
            best_match=0.94,
            supporting_seeds=["Soft Relay"],
            action="would add" if job.dry_run else "added",
        )
    ]


@router.post(f"/{DISCOGRAPHY}")
async def start_discography(dry_run: bool = True) -> BlastJobResult:
    """Open the synthetic artist mapping for a discography plan.

    Args:
        dry_run: Whether to complete without showing live removal choices.

    Returns:
        The new sample planner awaiting an artist mapping.

    Raises:
        HTTPException: Another sample plan is already active.
    """
    return _store_playlist(
        DISCOGRAPHY,
        BlastJobResult(
            job_id="sample-discography",
            command="plan_discographies",
            dry_run=dry_run,
            status="waiting",
            detail="Map the sample discography artist",
            discography_start_queue="Memory Lane",
            discography_pending_choice=DiscographyPendingChoice(
                kind="artist",
                artist="Vesper Static",
                artist_candidates=[
                    SomethingOldArtistOption(
                        spotify_id="sampleartist", name="Vesper Static"
                    )
                ],
            ),
        ),
    )


def _sample_discography_release(
    identifier: str, name: str, *, saved: bool = False, linked: bool = False
) -> DiscographyReleaseOption:
    return DiscographyReleaseOption(
        spotify_id=identifier,
        name=name,
        release_type="Album",
        release_date="2024-10-31",
        total_tracks=8,
        saved=saved,
        default=saved,
        linked=linked,
        artists=["Vesper Static"],
    )


def _sample_discography_review() -> DiscographyPendingChoice:
    return DiscographyPendingChoice(
        kind="release_review",
        request_id="sample-review-1",
        artist="Vesper Static",
        queue="Memory Lane",
        releases=[
            _sample_discography_release("samplestudio", "Soft Relay", saved=True),
            _sample_discography_release("samplelive", "Live at Dawn"),
        ],
        default_release_ids=["samplestudio"],
        remaining_slots=2,
    )


def _sample_discography_selection(
    pending: DiscographyPendingChoice, selected: list[str]
) -> list[DiscographyReleaseOption]:
    releases = {release.spotify_id: release for release in pending.releases}
    if not set(selected).issubset(releases):
        raise HTTPException(422, "Unknown sample discography release.")
    return [releases[identifier] for identifier in selected]


def _add_sample_discography_album(
    pending: DiscographyPendingChoice, update: DiscographyChoiceRequest
) -> DiscographyPendingChoice:
    _sample_discography_selection(pending, update.release_ids)
    if any(release.linked for release in pending.releases):
        raise HTTPException(422, "The sample album was already added.")
    if not update.album_references or any(
        reference
        not in {
            "spotify:album:samplelinked",
            "https://open.spotify.com/album/samplelinked",
        }
        for reference in update.album_references
    ):
        raise HTTPException(422, "Use the sample album URI spotify:album:samplelinked.")
    releases = list(pending.releases)
    releases.append(
        _sample_discography_release("samplelinked", "Signals at Dawn", linked=True)
    )
    return pending.model_copy(
        update={
            "request_id": "sample-review-2",
            "releases": releases,
            "default_release_ids": list(
                dict.fromkeys([*update.release_ids, "samplelinked"])
            ),
            "notices": ["Added sample album by link."],
        }
    )


def _record_sample_discography(
    job: BlastJobResult, releases: list[DiscographyReleaseOption]
) -> None:
    job.discography_total_releases = len(releases)
    job.discography_days = len(releases) / 2
    job.discography_next_queue = "Requeue"
    if releases:
        job.discography_results = [
            DiscographyArtistResult(
                spotify_id="sampleartist",
                artist="Vesper Static",
                queue="Memory Lane",
                releases=len(releases),
                days=len(releases) / 2,
                release_names=[release.name for release in releases],
                release_ids=[release.spotify_id for release in releases],
            )
        ]
    if releases and not job.dry_run:
        job.detail = "Confirm removal from the sample source queues"
        job.discography_pending_choice = DiscographyPendingChoice(kind="confirm")
        return
    job.discography_pending_choice = None
    job.status = "completed"
    job.detail = "Sample discography plan finished"


@router.post(f"/{DISCOGRAPHY}-jobs/{{job_id}}/choice")
async def choose_discography(
    job_id: str, update: DiscographyChoiceRequest
) -> BlastJobResult:
    """Apply a sample choice with the exact request identifier that displayed it.

    Args:
        job_id: Identifier of the active sample plan.
        update: The original request containing a selection or album references.

    Returns:
        The next proposal or terminal plan outcome.

    Raises:
        HTTPException: The proposal or decision no longer matches the sample.
    """
    job = await playlist_job(DISCOGRAPHY, job_id)
    pending = job.discography_pending_choice
    if pending is None or update.request_id != pending.request_id:
        raise HTTPException(409, "Discography proposal changed")
    if update.choice == "quit":
        return await cancel_playlist(DISCOGRAPHY, job_id)
    if pending.kind == "artist" and update.choice == "sampleartist":
        job.discography_pending_choice = _sample_discography_review()
        job.detail = "Review the releases for Vesper Static"
    elif pending.kind == "release_review" and update.choice == "add":
        job.discography_pending_choice = _add_sample_discography_album(pending, update)
    elif pending.kind == "release_review" and update.choice in {"select", "none"}:
        selected = update.release_ids if update.choice == "select" else []
        _record_sample_discography(
            job, _sample_discography_selection(pending, selected)
        )
    elif pending.kind == "confirm" and update.choice in {"apply", "keep"}:
        job.discography_pending_choice = None
        job.status = "completed"
        job.detail = (
            "Sample markers kept"
            if update.choice == "keep"
            else "Sample markers removed"
        )
    else:
        raise HTTPException(422, "Unknown sample discography decision.")
    return job


def _sample_release_artist(*, searched: bool = False) -> ReleaseCheckPendingChoice:
    return ReleaseCheckPendingChoice(
        kind="artist",
        artist="Vesper Static",
        artist_rank=1,
        artist_scrobbles=42,
        artist_candidates=[
            ReleaseCheckArtistOption(
                spotify_id="sampleband" if searched else "sampleartist",
                name="Vesper Static Band" if searched else "Vesper Static",
                popularity=52,
                followers=1200,
                exact_name=not searched,
            )
        ],
    )


def _sample_unattached_release() -> ReleaseCheckPendingChoice:
    return ReleaseCheckPendingChoice(
        kind="release",
        artist="Vesper Static",
        artist_rank=1,
        artist_scrobbles=42,
        release="Signals at Dawn",
        release_type="single",
        release_date="2024-10-30",
        first_track="Signals at Dawn",
        destinations=["Wine Cellar"],
        tags=["ambient"],
        unattached_single=True,
    )


@router.post(f"/{RELEASE_CHECK}")
async def start_release_check(dry_run: bool = True) -> BlastJobResult:
    """Begin the sample release check with an artist mapping prompt.

    Args:
        dry_run: Whether to preview the playlist decisions.

    Returns:
        The sample check with its dated window and current prompt.

    Raises:
        HTTPException: Another sample release check is already active.
    """
    return _store_playlist(
        RELEASE_CHECK,
        BlastJobResult(
            job_id="sample-release-check",
            command="check_new_releases",
            status="waiting",
            detail="Map the sample release artist",
            dry_run=dry_run,
            total=1,
            processed=0,
            release_check_checked_from="2024-10-24",
            release_check_checked_through="2024-10-31",
            release_check_pending_choice=_sample_release_artist(),
        ),
    )


def _finish_sample_release(job: BlastJobResult, decision: str) -> None:
    action = "would add" if job.dry_run else "added"
    job.release_check_results = [
        ReleaseCheckResultEntry(
            artist="Vesper Static",
            artist_rank=1,
            artist_scrobbles=42,
            spotify_artist_id="sampleband",
            release_id="sample-release",
            release="Signals at Dawn",
            release_type="single",
            release_date="2024-10-30",
            first_track="Signals at Dawn",
            wine_cellar_action=action if decision == "add" else decision,
            new_vintage_action="skip",
            dry_run=job.dry_run,
        )
    ]
    job.release_check_pending_choice = None
    job.processed = 1
    job.status = "completed"
    job.detail = "Sample new-release check finished"


@router.post(f"/{RELEASE_CHECK}-jobs/{{job_id}}/choice")
async def choose_release_check(
    job_id: str, update: ReleaseCheckChoiceRequest
) -> BlastJobResult:
    """Accept an artist search, mapping, or single-release decision.

    Args:
        job_id: Identifier of the active sample release check.
        update: The original release-check choice payload.

    Returns:
        The next prompt or the terminal sample result.

    Raises:
        HTTPException: The sample prompt or decision is unavailable.
    """
    job = await playlist_job(RELEASE_CHECK, job_id)
    prompt = job.release_check_pending_choice
    if prompt is None:
        raise HTTPException(409, "That sample release prompt is no longer active.")
    if update.choice == "quit":
        return await cancel_playlist(RELEASE_CHECK, job_id)
    if prompt.kind == "release" and update.choice in {"add", "pending", "skip"}:
        _finish_sample_release(job, update.choice)
        return job
    if prompt.kind == "artist":
        _choose_sample_release_artist(job, prompt, update.choice)
        return job
    raise HTTPException(422, "Unknown sample release decision.")


def _choose_sample_release_artist(
    job: BlastJobResult, prompt: ReleaseCheckPendingChoice, choice: str
) -> None:
    if choice.startswith("search:"):
        job.release_check_pending_choice = _sample_release_artist(searched=True)
        job.detail = "Sample Spotify artist results ready"
        return
    if choice == prompt.artist_candidates[0].spotify_id:
        job.release_check_pending_choice = _sample_unattached_release()
        job.detail = "Review the sample standalone single"
        return
    if choice in {"skip", "skip-artist"}:
        job.release_check_pending_choice = None
        job.status = "completed"
        job.detail = "Sample artist skipped"
        return
    raise HTTPException(422, "Unknown sample Spotify artist.")


@router.get("/{route}-jobs")
async def active_playlist_jobs(route: str) -> list[BlastJobResult]:
    """Return fixture activity for a known cockpit job family.

    Args:
        route: Job-family path segment.

    Returns:
        The active sample job, if present.

    Raises:
        HTTPException: The job family is outside the fixture.
    """
    if route not in {
        BLAST,
        BLAST_ARTISTS,
        DAILY,
        ANNUAL,
        FOUND_ART,
        DISCOGRAPHY,
        RELEASE_CHECK,
        NEW_KIDS,
        NEW_WINE,
        QUEUE_FILL,
        QUEUE_FLUSH,
        QUEUE_2,
        QUEUE_3,
        SLOW_LISTENING,
        SOMETHING_OLD,
        REQUEUE,
        PALACE,
        SAUVIGNON,
        HISTORY,
    }:
        raise HTTPException(404, "Unknown sample job family.")
    return [job for job in _jobs.playlists.get(route, []) if job.status in ACTIVE]


@router.get("/{route}-jobs/{job_id}")
async def playlist_job(route: str, job_id: str) -> BlastJobResult:
    """Poll a previously launched fixture job.

    Args:
        route: Job-family path segment.
        job_id: Identifier received at launch.

    Returns:
        Current state of the sample job.

    Raises:
        HTTPException: No matching fixture job exists.
    """
    for job in _jobs.playlists.get(route, []):
        if job.job_id == job_id:
            return job
    raise HTTPException(404, "Unknown sample playlist job.")


@router.post(f"/{REQUEUE}-jobs/{{job_id}}/choice")
async def choose_album(job_id: str, update: RequeueChoiceRequest) -> BlastJobResult:
    """Apply a decision to the exact pending album.

    Args:
        job_id: Identifier of the sample Requeue job.
        update: The observed choice ID and decision.

    Returns:
        The next choice or a terminal state.

    Raises:
        HTTPException: The choice no longer matches the offered album.
    """
    job = await playlist_job(REQUEUE, job_id)
    choice = job.requeue_pending_choice
    if choice is None or choice.request_id != update.request_id:
        raise HTTPException(409, "That sample album choice is no longer active.")
    if update.choice == "skip" and choice.request_id == "sample-choice-1":
        job.requeue_pending_choice = _successor(second=True)
        return job
    job.requeue_pending_choice = None
    job.status = "cancelled" if update.choice == "cancel" else "completed"
    job.detail = {
        "accept": "Sample album accepted",
        "skip": "No remaining sample albums",
        "cancel": "Sample album review cancelled",
    }[update.choice]
    if update.choice != "cancel":
        _present_requeue_sample(job, choice, accepted=update.choice == "accept")
    return job


def _present_requeue_sample(
    job: BlastJobResult, choice: RequeuePendingChoice, *, accepted: bool
) -> None:
    job.requeue_action = "advance" if accepted else "drop"
    job.requeue_artist = choice.artist
    job.requeue_source_track = choice.source_track
    job.requeue_source_release = choice.source_release
    job.playlist_length_before = 8
    job.playlist_length_after = 8 if accepted else 7
    if accepted:
        job.requeue_target_track = "Signals at Dawn"
        job.requeue_target_release = choice.release_name
        job.requeue_target_release_type = choice.release_type
        job.requeue_target_release_date = choice.release_date


@router.post(f"/{BLAST}-jobs/{{job_id}}/choice")
async def choose_blast_match(
    job_id: str, update: TrackMatchChoiceRequest
) -> BlastJobResult:
    """Accept a decision only for the currently displayed sample track.

    Args:
        job_id: Identity of the sample Blast job.
        update: The observed request and selected track.

    Returns:
        The next pending match or completed job.

    Raises:
        HTTPException: The match request no longer matches the current prompt.
    """
    job = await playlist_job(BLAST, job_id)
    choice = job.track_match_pending_choice
    if choice is None or choice.request_id != update.request_id:
        raise HTTPException(409, "That sample track choice is no longer active.")
    if choice.request_id == "match-sample-track-1":
        job.track_match_pending_choice = _blast_match(second=True)
        return job
    job.track_match_pending_choice = None
    job.status = "completed"
    job.detail = "Sample track matching completed"
    return job


@router.post(f"/{ANNUAL}-jobs/{{job_id}}/match")
async def choose_annual_match(
    job_id: str, update: TrackMatchChoiceRequest
) -> BlastJobResult:
    """Resolve or drop the exact annual album entry on offer.

    Args:
        job_id: Identity of the sample annual job.
        update: The observed request and selected album.

    Returns:
        The completed sample rankings with the chosen outcome.

    Raises:
        HTTPException: The offered choice has changed or the selection is unknown.
    """
    job = await playlist_job(ANNUAL, job_id)
    choice = job.track_match_pending_choice
    if choice is None or choice.request_id != update.request_id:
        raise HTTPException(409, "That sample annual match is no longer active.")
    if update.choice not in {"", choice.albums[0].spotify_id}:
        raise HTTPException(422, "Unknown sample annual album.")
    job.track_match_pending_choice = None
    job.new_year_result = _annual_plan(dropped=not update.choice)
    job.status = "completed"
    job.detail = "Annual sample rankings ready"
    return job


@router.post(f"/{FOUND_ART}-jobs/{{job_id}}/match")
async def choose_found_art_match(
    job_id: str, update: TrackMatchChoiceRequest
) -> BlastJobResult:
    """Resolve the current Found Art match against the original request.

    Args:
        job_id: Identity of the sample Found Art job.
        update: The observed request and selected track, or an empty choice.

    Returns:
        The completed sample recommendation and playlist result.

    Raises:
        HTTPException: The submitted request or selection is stale.
    """
    job = await playlist_job(FOUND_ART, job_id)
    choice = job.track_match_pending_choice
    if choice is None or update.request_id != choice.request_id:
        raise HTTPException(409, "That sample Found Art match is no longer active.")
    candidate = choice.candidates[0]
    if update.choice not in {"", candidate.spotify_id}:
        raise HTTPException(422, "Unknown sample Found Art track.")
    job.track_match_pending_choice = None
    job.status = "completed"
    job.detail = "Sample Found Art review finished"
    job.added = int(bool(update.choice))
    job.playlist_length_before = 7
    job.playlist_length_after = 7 + job.added
    job.found_art_results = [_found_art_result(candidate, bool(update.choice))]
    return job


def _found_art_result(
    candidate: TrackMatchOption, selected: bool
) -> FoundArtSelectionResult:
    return FoundArtSelectionResult(
        artist=candidate.artists[0],
        track=candidate.track,
        score=0.82,
        best_match=0.91,
        supporting_seeds=["Vesper Static"],
        base_rank=1,
        weekly_rank=0.95,
        spotify_match=candidate.track if selected else None,
        track_similarity=0.97 if selected else None,
        action="added" if selected else "no match",
    )


@router.post("/{route}-jobs/{job_id}/cancel")
async def cancel_playlist(route: str, job_id: str) -> BlastJobResult:
    """Stop the matched sample job and clear any pending choice.

    Args:
        route: Job-family path segment.
        job_id: Identifier of the active job.

    Returns:
        The cancelled sample job.
    """
    job = await playlist_job(route, job_id)
    job.status = "cancelled"
    job.detail = "Sample playlist job cancelled"
    job.requeue_pending_choice = None
    job.track_match_pending_choice = None
    job.new_kids_pending_choice = None
    job.discography_pending_choice = None
    job.release_check_pending_choice = None
    job.queue_pending_choice = None
    job.queue_3_pending_choice = None
    job.pending_choice = None
    job.slow_listening_pending_choice = None
    job.something_old_pending_choice = None
    job.sauvignon_pending_choice = None
    return job
