class ScanStopped(Exception):
    """A scan step decided the scan cannot continue. `message` is written for the user."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason
        self.message = message
