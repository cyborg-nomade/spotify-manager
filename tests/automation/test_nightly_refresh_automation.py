from __future__ import annotations

import importlib.util
import sys
from collections.abc import Iterable
from datetime import UTC
from datetime import datetime
from pathlib import Path
from types import ModuleType

import pytest
from pytest_mock import MockerFixture

from spotify_manager.application import automation_run
from spotify_manager.application.automation_artist_origins import refresh_artist_origins
from spotify_manager.domain.flush_mode import FlushState
from spotify_manager.infrastructure.automation_records import artifact_updates
from spotify_manager.infrastructure.automation_records import flush_observation
from tests.support.automation_flush import flush_payload


SCRIPT_PATH = (
    Path(__file__).resolve().parents[2] / ".github" / "scripts" / "nightly_refresh.py"
)
WORKFLOW_PATH = SCRIPT_PATH.parents[1] / "workflows" / "nightly-library-refresh.yml"


@pytest.fixture(scope="module")
def nightly() -> ModuleType:
    spec = importlib.util.spec_from_file_location("nightly_refresh_script", SCRIPT_PATH)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def test_maintenance_deadline_tracks_berlin_dst(nightly: ModuleType) -> None:
    winter = datetime(2026, 1, 15, 22, 30, tzinfo=UTC)
    summer = datetime(2026, 7, 15, 22, 30, tzinfo=UTC)
    manual = datetime(2026, 7, 15, 10, 0, tzinfo=UTC)

    assert nightly.maintenance_deadline(winter) == datetime(
        2026, 1, 16, 4, 0, tzinfo=UTC
    )
    assert nightly.maintenance_deadline(summer) == datetime(
        2026, 7, 16, 3, 0, tzinfo=UTC
    )
    assert nightly.maintenance_deadline(manual) == datetime(
        2026, 7, 15, 15, 0, tzinfo=UTC
    )
    assert nightly.scheduled_window_is_open(summer)
    assert not nightly.scheduled_window_is_open(manual)
    assert nightly.maintenance_window_start(summer) == datetime(
        2026, 7, 15, 20, 0, tzinfo=UTC
    )
    after_midnight = datetime(2026, 7, 15, 23, 0, tzinfo=UTC)
    assert nightly.maintenance_window_start(after_midnight) == datetime(
        2026, 7, 15, 20, 0, tzinfo=UTC
    )


def test_job_sets_select_incremental_or_full_rebuild(nightly: ModuleType) -> None:
    """Schedule a Last.fm refresh only, in the requested mode."""
    (recent,) = nightly.JOBS
    (full,) = nightly.FULL_REBUILD_JOBS
    assert recent.start_path == "/commands/update-scrobble-history?dry_run=false"
    assert full.start_path == f"{recent.start_path}&full_rebuild=true"


def test_required_environment_never_allows_missing_secrets(
    nightly: ModuleType,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("HF_SPACE_TOKEN", raising=False)
    monkeypatch.delenv("AUTOMATION_TOKEN", raising=False)

    with pytest.raises(
        nightly.AutomationError, match="HF_SPACE_TOKEN.*AUTOMATION_TOKEN"
    ):
        nightly.required_environment()

    monkeypatch.setenv("SPACE_URL", "https://example.test/app")
    monkeypatch.setenv("HF_SPACE_TOKEN", "hf-secret")
    monkeypatch.setenv("AUTOMATION_TOKEN", "automation-secret")
    assert nightly.required_environment() == (
        "https://example.test/app/",
        "hf-secret",
        "automation-secret",
    )


class FakeClient:
    def __init__(self, responses: Iterable[object], *, remaining: float = 100) -> None:
        self.responses = iter(responses)
        self.calls: list[tuple[str, str]] = []
        self.sleeps: list[int] = []
        self.remaining = remaining
        self.deadline = datetime(2026, 8, 25, 3, 0, tzinfo=UTC)

    def request(self, method: str, path: str, **_kwargs: object) -> object:
        """Observe request at the recorded boundary.

        Args:
            method: Original HTTP method.
            path: Isolated fixture file location.
            _kwargs:  kwargs supplied by this fixture.

        Returns:
            Recorded boundary result.
        """
        self.calls.append((method, path))
        response = next(self.responses)
        if isinstance(response, Exception):
            raise response
        return response

    def sleep(self, seconds: int) -> None:
        """Observe sleep at the recorded boundary.

        Args:
            seconds: Requested bounded wait.
        """
        self.sleeps.append(seconds)

    def artifact_times(self) -> dict[str, datetime] | None:
        """Observe durable artifact timestamp authority.

        Returns:
            Decoded aware timestamps, or none for an invalid container.
        """
        return artifact_updates(self.request("GET", "/library-mirrors/status"))

    def remaining_seconds(self) -> float:
        """Observe remaining seconds at the recorded boundary.

        Returns:
            Recorded boundary result.
        """
        return self.remaining

    def flush_mode_status(self) -> FlushState:
        """Read an independent policy response through the recorded boundary.

        Returns:
            Validated current policy.
        """
        return flush_observation(self.request("GET", "/flush-mode"))

    def check_flush_mode(self) -> FlushState:
        """Request an independent successful or failed count observation.

        Returns:
            Validated check response.
        """
        return flush_observation(self.request("POST", "/flush-mode/check"))


def test_nightly_artist_map_pins_current_history_and_waits_for_checkpoint() -> None:
    """Wait for the history index and submit one protected missing-only batch."""
    snapshot = "v1-" + "c" * 64
    ready = {"state": "ready", "metadata": {"snapshot": snapshot}}
    start = {"state": "running", "total": 2, "history_snapshot": snapshot}
    client = FakeClient(
        [
            {"state": "idle", "durable": True},
            {"state": "building", "checking": True},
            ready,
            start,
            {"state": "complete", "completed": 2},
        ],
        remaining=600,
    )
    assert refresh_artist_origins(client) == "Artist Map saved 2 new artist lookups."
    assert client.calls == [
        ("GET", "/lastfm/analytics/origins/status"),
        ("GET", "/lastfm/analytics/status?refresh=true"),
        ("GET", "/lastfm/analytics/status"),
        ("POST", f"/lastfm/analytics/origins/backfill?snapshot={snapshot}&limit=250"),
        ("GET", "/lastfm/analytics/origins/status"),
    ]
    assert client.sleeps == [5, 10]


def test_nightly_artist_map_leaves_existing_backfill_to_complete() -> None:
    """Nightly scheduling does not interrupt or duplicate the manual loader."""
    client = FakeClient([{"state": "running", "durable": True}], remaining=600)
    assert refresh_artist_origins(client) == "An Artist Map lookup is already running."
    assert client.calls == [("GET", "/lastfm/analytics/origins/status")]


def test_start_job_reconnects_to_its_existing_job(nightly: ModuleType) -> None:
    spec = nightly.JOBS[0]
    client = FakeClient([nightly.ApiError(409, {"detail": {"job_id": "existing"}})])

    assert nightly.start_job(client, spec) == "existing"


def test_scrobble_job_waits_for_an_unrelated_playlist_job(
    nightly: ModuleType,
) -> None:
    client = FakeClient(
        [
            nightly.ApiError(
                409,
                {"detail": {"job_id": "other", "command": "found_art"}},
            ),
            {"job_id": "history"},
        ]
    )

    assert nightly.start_job(client, nightly.JOBS[0]) == "history"
    assert client.sleeps == [nightly.BLOCKED_RETRY_SECONDS]


def test_poll_job_reports_completion_and_space_restart(nightly: ModuleType) -> None:
    spec = nightly.JOBS[0]
    completed = FakeClient(
        [
            {"status": "running", "detail": "working"},
            {"status": "completed", "detail": "done"},
        ]
    )
    assert nightly.poll_job(completed, spec, "job") == "completed"
    assert completed.sleeps == [nightly.POLL_SECONDS]

    lost = FakeClient([nightly.ApiError(404, {"detail": "missing"})])
    with pytest.raises(nightly.JobLostError, match="Space restart"):
        nightly.poll_job(lost, spec, "job")

    cancelled = FakeClient([{"status": "cancelled", "detail": "Progress was saved."}])
    assert nightly.poll_job(cancelled, spec, "job") == "paused"


def test_poll_job_cancels_at_the_deadline(nightly: ModuleType) -> None:
    spec = nightly.JOBS[0]
    client = FakeClient([{"status": "cancelling"}], remaining=0)

    assert nightly.poll_job(client, spec, "job") == "deadline"
    assert client.calls == [("POST", spec.cancel_path.format(job_id="job"))]


def test_poll_job_keeps_following_automatic_rate_limit_retries(
    nightly: ModuleType,
) -> None:
    """Keep tracking the scheduled job through repeated cooldowns.

    Args:
        nightly: Loaded automation entry point with isolated external resources.
    """
    client = FakeClient(
        [
            {"status": "waiting", "detail": "Rate limit reached; retry 1"},
            {"status": "running", "detail": "Retrying request"},
            {"status": "waiting", "detail": "Rate limit reached; retry 2"},
            {"status": "completed", "detail": "History updated"},
        ]
    )
    assert nightly.poll_job(client, nightly.JOBS[0], "history") == "completed"
    assert client.sleeps == [nightly.POLL_SECONDS] * 3


def test_nightly_refresh_stops_cleanly_after_a_rate_limit(
    nightly: ModuleType,
    mocker: MockerFixture,
) -> None:
    """Verify nightly refresh stops cleanly after a rate limit.

    Args:
        nightly: Loaded automation entry point.
        mocker: Isolated mocks for the original I/O and application boundaries.
    """
    client = FakeClient([{"status": "ok"}, flush_payload()])
    stages = mocker.patch.object(automation_run, "run_job", return_value="paused")

    assert nightly.run_nightly_refresh(client) == 0
    assert client.calls == [("GET", "/health"), ("POST", "/flush-mode/check")]
    stages.assert_called_once()


def test_duplicate_schedule_skips_when_all_artifacts_are_fresh(
    nightly: ModuleType,
    mocker: MockerFixture,
) -> None:
    """Verify duplicate schedule skips when all artifacts are fresh.

    Args:
        nightly: Loaded automation entry point.
        mocker: Isolated mocks for the original I/O and application boundaries.
    """
    files = [
        {
            "filename": filename,
            "exists": True,
            "updated_at": "2026-08-29T00:30:00+00:00",
        }
        for filename in nightly.DURABLE_ARTIFACT_FILENAMES
    ]
    client = FakeClient([{"status": "ok"}, flush_payload(), {"files": files}])
    stage = mocker.patch.object(
        automation_run,
        "run_job",
        side_effect=AssertionError("fresh duplicate must not start jobs"),
    )

    assert (
        nightly.run_nightly_refresh(
            client,
            freshness_threshold=datetime(2026, 8, 28, 20, 0, tzinfo=UTC),
        )
        == 0
    )
    assert client.calls == [
        ("GET", "/health"),
        ("POST", "/flush-mode/check"),
        ("GET", "/library-mirrors/status"),
    ]
    stage.assert_not_called()


@pytest.mark.parametrize(
    ("stale_filename", "expected"),
    [("artists_total.json", True), ("lastfmstats-man-et-arms.json", False)],
)
def test_freshness_uses_only_lastfm_history(
    nightly: ModuleType,
    stale_filename: str,
    expected: bool,
) -> None:
    """Exclude stale Spotify snapshots from the Last.fm freshness decision."""
    files = [
        {
            "filename": filename,
            "exists": True,
            "updated_at": (
                "2026-08-28T19:59:00+00:00"
                if filename == stale_filename
                else "2026-08-29T00:30:00+00:00"
            ),
        }
        for filename in (*nightly.DURABLE_ARTIFACT_FILENAMES, "artists_total.json")
    ]
    client = FakeClient([{"files": files}])

    assert (
        nightly.durable_artifacts_are_fresh(
            client,
            datetime(2026, 8, 28, 20, 0, tzinfo=UTC),
        )
        is expected
    )


def test_connection_check_requires_lastfm_history_only(
    nightly: ModuleType,
) -> None:
    """Allow missing Spotify artifacts while requiring published scrobbles."""
    files = [
        {"filename": name, "exists": True}
        for name in nightly.DURABLE_ARTIFACT_FILENAMES
    ]
    files.insert(0, {"filename": "artists_total.json", "exists": False})
    client = FakeClient(
        [
            {"status": "ok"},
            {"status": "ok"},
            {"files": files},
            {"revision": "state-sha"},
            {
                "paths": {
                    "/commands/example-jobs": {"get": {}},
                    "/commands/example-jobs/{job_id}": {"get": {}},
                }
            },
            [],
            flush_payload(),
        ]
    )

    assert nightly.run_connection_check(client) == 0

    missing = FakeClient(
        [
            {"status": "ok"},
            {"status": "ok"},
            {"files": files[:-1]},
        ]
    )
    with pytest.raises(nightly.AutomationError, match="lastfmstats-man-et-arms"):
        nightly.run_connection_check(missing)


def test_workflow_schedules_weekend_full_rebuild() -> None:
    workflow = WORKFLOW_PATH.read_text()

    assert 'cron: "17 19 * * 0-5"' in workflow
    assert 'cron: "17 0 * * 1-6"' in workflow
    assert 'cron: "37 19 * * 6"' in workflow
    assert 'cron: "37 0 * * 0"' in workflow
    assert workflow.count('timezone: "Europe/Berlin"') == 4
    assert "--full-rebuild" in workflow
    assert "--scheduled" in workflow


@pytest.mark.parametrize(
    "timestamp,expected",
    [
        ("2026-12-31T23:00:00+00:00", True),
        ("2026-12-31T22:59:59+00:00", False),
        ("2026-10-04T00:30:00+02:00", False),
        ("2026-10-11T00:30:00+02:00", False),
        ("2026-11-01T00:30:00+01:00", False),
        ("2026-11-07T00:30:00+01:00", False),
    ],
)
def test_new_year_scrobble_rebuild_override(
    nightly: ModuleType, timestamp: str, expected: bool
) -> None:
    """Select the annual override without a separate monthly history schedule.

    Args:
        nightly: Loaded automation entry point.
        timestamp: Calendar instant, including Berlin New Year's boundary.
        expected: Whether a history-only override is required.
    """
    assert nightly.scrobble_rebuild_due(datetime.fromisoformat(timestamp)) is expected


def test_new_year_selects_only_full_lastfm_job(nightly: ModuleType) -> None:
    """Apply the annual rebuild override without adding any Spotify jobs."""
    assert nightly.refresh_jobs(full_rebuild=False, scrobble_rebuild=True) == (
        nightly.FULL_REBUILD_JOBS
    )


@pytest.mark.parametrize(
    "state,paths,jobs,error",
    [
        ({}, {}, [], "state dataset"),
        ({"revision": "sha"}, {}, [], "No active-job"),
        (
            {"revision": "sha"},
            {"/commands/example-jobs": {}},
            [{"job_id": "active"}],
            "Active jobs",
        ),
    ],
)
def test_connection_check_prevents_unsafe_deployment(
    nightly, state, paths, jobs, error
):
    files = [
        {"filename": name, "exists": True}
        for name in nightly.DURABLE_ARTIFACT_FILENAMES
    ]
    client = FakeClient(
        [
            {"status": "ok"},
            {"status": "ok"},
            {"files": files},
            state,
            {"paths": paths},
            jobs,
        ]
    )
    with pytest.raises(nightly.AutomationError, match=error):
        nightly.run_connection_check(client)


def test_gateway_html_error_retains_http_status(nightly, monkeypatch):
    from io import BytesIO
    from urllib.error import HTTPError

    def unauthorized(*args, **kwargs):
        raise HTTPError(
            "https://space.test/health",
            404,
            "Not found",
            {},
            BytesIO(b"<html>Private Space</html>"),
        )

    monkeypatch.setattr(nightly, "urlopen", unauthorized)
    client = nightly.SpaceClient(
        "https://space.test/",
        "test-hf",
        "test-automation",
        datetime(2099, 1, 1, tzinfo=UTC),
    )
    with pytest.raises(nightly.ApiError) as raised:
        client.request("GET", "/health")
    assert raised.value.status == 404
    assert "HF_SPACE_TOKEN" in str(raised.value)
    assert "test-hf" not in str(raised.value)
