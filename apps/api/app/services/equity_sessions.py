"""Published core equity hours only, in Eastern time. No live exchange status.

Reviewed for 2026 and 2027 on 2026-12-23. Extend BOTH date sets and the
coverage interval after checking each venue's published exceptions. Do not
copy US settlement holidays from TMX into the Canadian trading calendar.
https://www.tsx.com/en/trading/calendars-and-trading-hours/calendar?lang=en
https://www.tsx.com/en/news?id=1201
https://www.nyse.com/trade/hours-calendars
https://www.nasdaq.com/market-activity/stock-market-holiday-schedule

No derivatives, auctions outside the core window, extended sessions or
unscheduled halts. Closing prints are observations, not a new open session.
"""

from datetime import date, datetime, time, timedelta
from functools import lru_cache
from typing import Literal
from zoneinfo import ZoneInfo

EASTERN = ZoneInfo("America/Toronto")
Session = Literal["open", "closed", "unknown"]
Calendar = Literal["tsx", "us"]
_VENUES: dict[str, Calendar] = {
    **dict.fromkeys(("TSX", "TSXV", "TOR", "VAN", "TORONTO STOCK EXCHANGE"), "tsx"),
    **dict.fromkeys((
        "NYSE", "NYQ", "PCX", "NYSEARCA", "ASE", "AMEX",
        "NASDAQ", "NMS", "NGM", "NCM", "NASDAQGS", "NASDAQGM", "NASDAQCM",
    ), "us"),
}


def _dates(days: str) -> frozenset[date]:
    return frozenset(map(date.fromisoformat, days.split()))


_CLOSED = {
    "tsx": _dates("""
        2026-01-01 2026-02-16 2026-04-03 2026-05-18 2026-07-01
        2026-08-03 2026-09-07 2026-10-12 2026-12-25 2026-12-28
        2027-01-01 2027-02-15 2027-03-26 2027-05-24 2027-07-01
        2027-08-02 2027-09-06 2027-10-11 2027-12-27 2027-12-28
    """),
    "us": _dates("""
        2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25
        2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25
        2027-01-01 2027-01-18 2027-02-15 2027-03-26 2027-05-31
        2027-06-18 2027-07-05 2027-09-06 2027-11-25 2027-12-24
    """),
}
_EARLY = {
    "tsx": _dates("2026-12-24 2027-12-24"),
    "us": _dates("2026-11-27 2026-12-24 2027-11-26"),
}


@lru_cache(maxsize=64)
def _hours(calendar: Calendar, day: date) -> tuple[datetime, datetime] | None:
    if day.weekday() >= 5 or day in _CLOSED[calendar]:
        return None
    close = 13 if day in _EARLY[calendar] else 16
    return datetime.combine(day, time(9, 30), EASTERN), datetime.combine(day, time(close), EASTERN)


def scheduled_equity_holiday(exchange: str, day: date) -> bool:
    """Only a known closure is evidence here. No inference of an open session."""
    calendar = _VENUES.get(exchange.strip().upper())
    return calendar is not None and day in _CLOSED[calendar]


def equity_window(exchange: str, checked: datetime) -> tuple[Session, datetime | None, datetime | None]:
    """Return the current session or the most recently completed one."""
    calendar = _VENUES.get(exchange.strip().upper())
    now = checked.astimezone(EASTERN)
    day = now.date()
    if calendar is None or day.year not in (2026, 2027):
        return "unknown", None, None
    # Bounded across long weekends and year boundaries. No invented prior close.
    for _ in range(7):
        if day.year < 2026:
            break
        hours = _hours(calendar, day)
        if hours and now >= hours[0]:
            start, end = hours
            return ("open" if now < end else "closed"), start, end
        day -= timedelta(days=1)
    return "closed", None, None
