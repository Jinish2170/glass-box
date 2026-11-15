from dataclasses import dataclass
from enum import StrEnum


class ScanMode(StrEnum):
    QUICK = "quick"
    STANDARD = "standard"
    DEEP = "deep"


@dataclass(frozen=True)
class ModeLimits:
    max_pages: int
    max_seconds: float
    max_steps: int  # agent tool calls
    max_tokens: int  # model tokens (prompt + output) for the whole scan


# Starting guesses (DESIGN.md section 3) - tune after measuring real scans.
# The free model allowance (about 3M tokens a week) is shared by every scan.
MODE_LIMITS: dict[ScanMode, ModeLimits] = {
    ScanMode.QUICK: ModeLimits(max_pages=1, max_seconds=180, max_steps=12, max_tokens=60_000),
    ScanMode.STANDARD: ModeLimits(max_pages=5, max_seconds=300, max_steps=30, max_tokens=150_000),
    ScanMode.DEEP: ModeLimits(max_pages=15, max_seconds=600, max_steps=60, max_tokens=300_000),
}
