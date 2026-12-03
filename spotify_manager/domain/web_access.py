"""Original shared-password bypass decisions independent of HTTP or secrets I/O."""

import hmac
from typing import Protocol


COCKPIT_ASSETS = frozenset(
    {
        "cockpit-v1.css",
        "shell-v1.css",
        "design-v1.css",
        "requests-v1.js",
        "ui-v1.js",
        "playlist-job-v1.js",
        "recovery-v1.js",
        "annual-v1.js",
        "album-discovery-v1.js",
        "discovery-v1.js",
        "discographies-v1.js",
        "release-check-v1.js",
        "library-mirrors-v1.js",
        "queue-v1.js",
        "queue-3-v1.js",
        "new-wine-v1.js",
        "slow-listening-v1.js",
        "something-old-v1.js",
        "requeue-v1.js",
        "palace-v1.js",
        "sauvignon-v1.js",
        "scrobble-history-v1.js",
        "session-v1.js",
        "signal-board-v1.js",
        "shared-state-v1.js",
        "flush-mode-v1.js",
        "space-grotesk-latin-v1.woff2",
        "ibm-plex-mono-latin-v1.woff2",
        "SPACE-GROTESK-OFL.txt",
        "IBM-PLEX-MONO-OFL.txt",
    }
)
LISTENING_ASSETS = frozenset(
    {
        "explorer-v1.js",
        "archive-status-v1.js",
        "explorer-session-v1.js",
        "selection-v1.js",
        "listening-details-v1.js",
        "overview-v1.js",
        "taste-v1.js",
        "discoveries-v1.js",
        "time-capsule-v1.js",
        "scrobble-map-v1.js",
        "charts-v1.js",
        "eras-v1.js",
        "library-v1.js",
        "library-bridge-v1.js",
        "library-review-v1.js",
        "playlist-preview-v1.js",
        "playlist-view-v1.js",
        "spotify-export-v1.js",
        "rediscovery-v1.js",
        "rediscovery-view-v1.js",
        "tags-v1.js",
        "tag-atlas-v1.js",
        "origins-v1.js",
        "artist-map-v1.js",
        "artist-filter-v1.js",
        "lookup-status-v1.js",
        "quilt-v1.js",
        "album-quilt-v1.js",
        "sessions-v1.js",
        "sessions-view-v1.js",
        "world-110m-v1.geojson",
        "NATURAL-EARTH-NOTICE.txt",
        "tables-v1.js",
        "explorer-v1.css",
        "echarts-6.0.0.min.js",
        "ECHARTS-LICENSE.txt",
        "ECHARTS-NOTICE.txt",
    }
)
OPEN_PATHS = frozenset(
    {
        "/",
        "/index.html",
        "/genre-reveal",
        "/genre-reveal/",
        "/health",
        "/favicon.ico",
        "/lastfm",
        "/lastfm/",
    }
    | {"/cockpit/assets/" + name for name in COCKPIT_ASSETS}
    | {"/lastfm/assets/" + name for name in LISTENING_ASSETS}
)


def listening_asset_cache_control(filename: str) -> str:
    """Keep mutable explorer code fresh while retaining the pinned chart cache.

    Args:
        filename: Explicitly allowed explorer asset basename.

    Returns:
        Revalidation policy for application assets or immutable chart bytes.
    """
    if filename == "echarts-6.0.0.min.js":
        return "public, max-age=31536000, immutable"
    return "no-cache"


def is_open(password: str | None, method: str, path: str) -> bool:
    """Select original ungated requests before observing credentials.

    Args:
        password: Original configured password or disabled gate.
        method: Original HTTP method.
        path: Original URL path without query parameters.

    Returns:
        Whether the original gate allows the request without credential reads.
    """
    return password is None or method == "OPTIONS" or path in OPEN_PATHS


class RequestPeer(Protocol):
    """Observe the direct socket peer only when local bypass is considered."""

    def is_loopback(self) -> bool:
        """Read whether the direct peer is local.

        Returns:
            Whether the socket peer is a loopback address.
        """
        ...


def credential_matches(
    supplied: str,
    expected: str,
    automation: str,
    expected_automation: str | None,
    allow_loopback: bool,
    peer: RequestPeer,
) -> bool:
    """Retain automation, lazy local-peer and constant-time password precedence.

    Args:
        supplied: Original password header.
        expected: Original configured password.
        automation: Original automation header.
        expected_automation: Original configured automation token.
        allow_loopback: Original local development flag.
        peer: Delayed observation of the direct socket peer.

    Returns:
        Original request authorization decision.

    Raises:
        TypeError: Original string comparison rejects a supplied value.
    """
    if (
        automation
        and expected_automation
        and hmac.compare_digest(automation, expected_automation)
    ):
        return True
    if supplied and allow_loopback and peer.is_loopback():
        return True
    return hmac.compare_digest(supplied, expected)
