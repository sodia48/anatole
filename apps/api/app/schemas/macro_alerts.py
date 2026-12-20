"""Authenticated macro alerts; only accept canonical public-data selectors."""
from __future__ import annotations

from typing import Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

Kind = Literal[
    "yield", "bps", "inverse", "normal", "policy", "spread", "change", "decision",
    "issue", "auction", "maturity", "budget", "inflation", "unemployment",
    "real_gdp_growth", "net_debt_gdp", "score", "housing", "prices",
]
REGIONS = ("AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT")
TENORS = ("1M", "3M", "6M", "1Y", "2Y", "3Y", "5Y", "7Y", "10Y", "Long")
ANNUAL = {"inflation", "unemployment", "real_gdp_growth", "net_debt_gdp", "score"}
WINDOWS = {"budget", "issue", "auction", "maturity", "decision"}
CROSSINGS = {"change", "normal", "inverse"}


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class MacroRule(Input):
    kind: Kind
    tenor: str = ""
    region: str = ""
    dir: Literal["above", "below", ""] = ""
    level: float | None = Field(default=None, ge=-10_000, le=10_000_000, strict=True)

    @model_validator(mode="after")
    def validate_selectors(self) -> Self:
        regional = self.kind in ANNUAL | {"budget", "issue", "maturity"}
        if regional and self.region not in (*REGIONS, "CA") or not regional and self.region:
            raise ValueError("Invalid region for this category")
        if self.kind == "score" and self.region == "CA":
            raise ValueError("The relative score requires a province or territory")
        term = self.kind in {"yield", "bps"}
        if term and self.tenor not in TENORS or not term and self.tenor:
            raise ValueError("Invalid tenor for this category")
        if self.kind in CROSSINGS:
            if self.dir or self.level is not None:
                raise ValueError("This event does not use a threshold")
        elif self.kind in WINDOWS:
            if self.dir or self.level is None or not self.level.is_integer() or not 0 <= self.level <= 365:
                raise ValueError("Expected a whole-day window from 0 to 365")
        elif not self.dir or self.level is None:
            raise ValueError("Direction and threshold required")
        elif self.kind not in ("housing", "prices") and self.level > 10_000:
            raise ValueError("Threshold out of range")
        if self.level == 0:
            self.level = 0.0  # +0 and -0 designate the same rule
        return self


class RuleBatch(Input):
    rules: list[MacroRule] = Field(min_length=1, max_length=100)


class RuleSwitch(Input):
    active: StrictBool


class MacroPreferences(Input):
    muted: list[Kind] = Field(max_length=32)


class PushEndpoint(Input):
    endpoint: str = Field(min_length=1, max_length=2048, repr=False)


class PushOptIn(PushEndpoint):
    consent: StrictBool
