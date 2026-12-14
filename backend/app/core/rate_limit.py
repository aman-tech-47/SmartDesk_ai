from __future__ import annotations

from collections import defaultdict, deque
from threading import Lock
import time


class SlidingWindowRateLimiter:
    """In-memory thread-safe sliding-window rate limiter."""

    def __init__(self) -> None:
        self._buckets: dict[str, deque[float]] = defaultdict(deque)
        self._lock = Lock()

    def allow(self, key: str, *, limit: int, window_seconds: int) -> bool:
        """Record an attempt if below limit within window_seconds; return True if allowed."""
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._buckets[key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= limit:
                return False
            bucket.append(now)
            return True

    def clear(self) -> None:
        """Reset all tracked rate-limit buckets (used by automated tests)."""
        with self._lock:
            self._buckets.clear()


email_rate_limiter = SlidingWindowRateLimiter()
