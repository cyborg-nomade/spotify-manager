"""Original library-specific synchronous retry attempts, audits and wait decisions."""

from dataclasses import dataclass

from requests.exceptions import ConnectionError as RequestsConnectionError
from requests.exceptions import Timeout as RequestsTimeout
from spotipy.exceptions import SpotifyException

from spotify_manager.application.library_analysis_effects import AnalysisFiles
from spotify_manager.application.library_analysis_values import Checkpoint
from spotify_manager.application.library_analysis_values import Echo
from spotify_manager.application.library_analysis_values import LibraryAnalysisPaths
from spotify_manager.application.library_analysis_values import Sleep
from spotify_manager.application.retry_attempts import RetryAttempts
from spotify_manager.domain.library_analysis import rate_limit_delay
from spotify_manager.domain.library_analysis import retry_delay
from spotify_manager.domain.library_analysis_values import LibraryAnalysisCancelledError
from spotify_manager.domain.library_analysis_values import LibrarySyncError
from spotify_manager.domain.library_analysis_values import RetryNotice
from spotify_manager.domain.library_analysis_values import RetryWait
from spotify_manager.infrastructure.spotify.retry import get_retry_after_seconds
from spotify_manager.infrastructure.spotify.retry import handle_spotify_exception
from spotify_manager.infrastructure.spotify.retry import is_spotify_quota_error


@dataclass(frozen=True)
class LibraryRetry:
    """Bind original retry audit, presenter, limits and caller-supplied waiting.

    Args:
        paths: Original independent output family.
        checkpoint: Original mutable accepted progress.
        files: Original ordered audit and clock boundaries.
        output: Original retry presenter.
        wait: Original optional interactive retry decision.
        sleep: Original blocking default wait.
        base_seconds: Original first transient delay.
        max_seconds: Original maximum transient delay.
    """

    paths: LibraryAnalysisPaths
    checkpoint: Checkpoint
    files: AnalysisFiles
    output: Echo
    wait: RetryWait | None
    sleep: Sleep
    base_seconds: int
    max_seconds: int

    def attempts(
        self, description: str, max_attempts: int | None = None
    ) -> RetryAttempts:
        """Open the original library retry boundary for a direct request.

        Args:
            description: Original operation label.
            max_attempts: Original optional attempt limit.

        Returns:
            Scopes sharing the original server and transport failure counter.
        """
        return RetryAttempts(LibraryAttemptPolicy(self, description, max_attempts))

    async def _server_wait(
        self, error: SpotifyException, attempt: int, description: str
    ) -> None:
        delay = retry_delay(self.base_seconds, self.max_seconds, attempt)
        notice = RetryNotice(error.http_status, description, attempt, delay)
        await self.files.event(
            self.paths,
            str(self.checkpoint["run_id"]),
            "server_retry_scheduled",
            http_status=error.http_status,
            operation=description,
            attempt=attempt,
            delay_seconds=delay,
        )
        self.output.echo(
            f"Spotify HTTP {error.http_status} while {description}; "
            f"retrying in {delay} seconds (attempt {attempt})."
        )
        await self._wait(notice, error)

    async def _rate_limit_wait(
        self, error: SpotifyException, attempt: int, description: str
    ) -> None:
        delay = rate_limit_delay(get_retry_after_seconds(error), attempt)
        notice = RetryNotice(429, description, attempt, delay)
        await self.files.event(
            self.paths,
            str(self.checkpoint["run_id"]),
            "rate_limit_retry_scheduled",
            operation=description,
            attempt=attempt,
            delay_seconds=delay,
        )
        self.output.echo(
            f"Spotify rate limit reached while {description}; "
            f"retrying automatically in {delay} seconds (attempt {attempt})."
        )
        await self._wait(notice, error)

    async def _transport_wait(
        self,
        error: RequestsConnectionError | RequestsTimeout,
        attempt: int,
        description: str,
    ) -> None:
        delay = retry_delay(self.base_seconds, self.max_seconds, attempt)
        notice = RetryNotice(None, description, attempt, delay)
        await self.files.event(
            self.paths,
            str(self.checkpoint["run_id"]),
            "transport_retry_scheduled",
            error=type(error).__name__,
            operation=description,
            attempt=attempt,
            delay_seconds=delay,
        )
        self.output.echo(
            f"Spotify connection interrupted while {description}; "
            f"retrying in {delay} seconds (attempt {attempt})."
        )
        await self._wait(notice, error)

    async def _wait(self, notice: RetryNotice, error: BaseException) -> None:
        should_continue = (
            (await self.wait.wait(notice))
            if self.wait is not None
            else (await _default_wait(notice.delay_seconds, self.sleep))
        )
        if not should_continue:
            raise LibraryAnalysisCancelledError(
                "Live analysis paused during a Spotify retry wait."
            ) from error


async def _default_wait(delay: int, sleep: Sleep) -> bool:
    await sleep.sleep(delay)
    return True


def _validate_spotify_failure(error: SpotifyException, description: str) -> None:
    if error.http_status is None or not 500 <= error.http_status <= 599:
        raise LibrarySyncError(
            f"Spotify request failed while {description} "
            f"(HTTP {error.http_status}): {error.msg}"
        ) from error


def _check_server_attempt(
    error: SpotifyException, attempt: int, description: str, maximum: int | None
) -> None:
    if maximum is not None and attempt >= maximum:
        raise LibrarySyncError(
            f"Spotify HTTP {error.http_status} persisted for {attempt} attempts "
            f"while {description}."
        ) from error


def _check_transport_attempt(
    error: RequestsConnectionError | RequestsTimeout,
    attempt: int,
    description: str,
    maximum: int | None,
) -> None:
    if maximum is not None and attempt >= maximum:
        raise LibrarySyncError(
            f"Spotify connection remained unavailable for {attempt} attempts "
            f"while {description}."
        ) from error


@dataclass
class LibraryAttemptPolicy:
    """Own the original shared attempt counter for one library request.

    Args:
        retry: Original library wait, audit and presentation resources.
        description: Original operation label.
        maximum: Original optional maximum attempts.
        failures: Shared server and transport failure count.
        rate_limits: Independent cooldown count, without a retry limit.
    """

    retry: LibraryRetry
    description: str
    maximum: int | None
    failures: int = 0
    rate_limits: int = 0

    def start(self) -> None:
        """Begin the original request without an additional observation."""

    def accepted(self) -> None:
        """Accept the request without an additional observation."""

    async def failed(self, error: BaseException) -> bool:
        """Apply the original server or transport failure policy.

        Args:
            error: Original request failure.

        Returns:
            Whether another original attempt is permitted.
        """
        if isinstance(error, SpotifyException):
            await self._spotify_failure(error)
            return True
        if isinstance(error, (RequestsConnectionError, RequestsTimeout)):
            self.failures += 1
            _check_transport_attempt(
                error, self.failures, self.description, self.maximum
            )
            await self.retry._transport_wait(error, self.failures, self.description)
            return True
        return False

    async def _spotify_failure(self, error: SpotifyException) -> None:
        if is_spotify_quota_error(error):
            handle_spotify_exception(error)
        if error.http_status == 429:
            self.rate_limits += 1
            await self.retry._rate_limit_wait(error, self.rate_limits, self.description)
            return
        _validate_spotify_failure(error, self.description)
        self.failures += 1
        _check_server_attempt(error, self.failures, self.description, self.maximum)
        await self.retry._server_wait(error, self.failures, self.description)
