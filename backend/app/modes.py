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


# Starting guesses (DESIGN.md section 3) - tune after measuring real scans.
MODE_LIMITS: dict[ScanMode, ModeLimits] = {
    ScanMode.QUICK: ModeLimits(max_pages=1, max_seconds=180),
    ScanMode.STANDARD: ModeLimits(max_pages=5, max_seconds=300),
    ScanMode.DEEP: ModeLimits(max_pages=15, max_seconds=600),
}
