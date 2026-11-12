from typing import Any


class ScanStopped(Exception):
    """A scan step decided the scan cannot continue. `message` is written for the user; `evidence` backs it up."""

    def __init__(self, reason: str, message: str, evidence: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message
        self.evidence = evidence or {}
