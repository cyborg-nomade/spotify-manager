"""Standard-library values shared by nightly automation and its adapters."""

from dataclasses import dataclass
from datetime import timedelta


ACTIVE_STATUSES = {"queued", "running", "waiting", "cancelling"}
TRANSIENT_HTTP_STATUSES = {429, 500, 502, 503, 504}
POLL_SECONDS = 20
BLOCKED_RETRY_SECONDS = 60
REQUEST_RETRY_SECONDS = 20
MANUAL_MAX_RUNTIME = timedelta(hours=5)
DURABLE_ARTIFACT_FILENAMES = frozenset({"lastfmstats-man-et-arms.json"})


class AutomationError(RuntimeError):
    """Raised when the nightly refresh cannot finish safely."""


class DeadlineReachedError(AutomationError):
    """Raised when the nightly maintenance window closes."""


class JobLostError(AutomationError):
    """Raised when a Space restart discards an in-memory job handle."""


class ApiError(AutomationError):
    """Represent one non-transient response from the Space API."""

    def __init__(self, status: int, payload: object) -> None:
        """Retain the HTTP status and decoded FastAPI response.

        Args:
            status: Original rejected HTTP status.
            payload: Original unvalidated decoded API response.
        """
        super().__init__(f"Space API returned HTTP {status}: {payload}")
        self.status = status
        self.payload = payload


@dataclass(frozen=True)
class JobSpec:
    """One scheduled API job and its polling routes.

    Args:
        label: Original visible job label.
        command: Original API command identity.
        start_path: Original start path including query parameters.
        status_path: Original status route with its job identity placeholder.
        cancel_path: Original cancellation route with its job identity placeholder.
    """

    label: str
    command: str
    start_path: str
    status_path: str
    cancel_path: str


def refresh_jobs(
    *, full_rebuild: bool, scrobble_rebuild: bool = False
) -> tuple[JobSpec, ...]:
    """Select the scheduled Last.fm refresh.

    Args:
        full_rebuild: Rebuild Last.fm history completely.
        scrobble_rebuild: Also rebuild history during a Recent run, for New Year.

    Returns:
        Last.fm job with its start, status and cancellation routes.
    """
    start = "/commands/update-scrobble-history?dry_run=false"
    if full_rebuild or scrobble_rebuild:
        start += "&full_rebuild=true"
    return (
        JobSpec(
            "Last.fm scrobble history",
            "update_scrobble_history",
            start,
            "/commands/update-scrobble-history-jobs/{job_id}",
            "/commands/update-scrobble-history-jobs/{job_id}/cancel",
        ),
    )


JOBS = refresh_jobs(full_rebuild=False)
FULL_REBUILD_JOBS = refresh_jobs(full_rebuild=True)
