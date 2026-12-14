from datetime import UTC, date, time, timedelta

from app.shifts import shift_bounds


def elapsed(s, e):
    # Same-tz datetime subtraction in Python is wall-clock; real duration needs UTC.
    return e.astimezone(UTC) - s.astimezone(UTC)


def test_same_day_shift():
    s, e = shift_bounds(date(2026, 12, 14), time(8), time(16))
    assert (s.hour, e.hour, e.date()) == (8, 16, date(2026, 12, 14))


def test_crosses_midnight():
    s, e = shift_bounds(date(2026, 12, 14), time(16), time(0))
    assert e.date() == date(2026, 12, 15) and e - s == timedelta(hours=8)
    s, e = shift_bounds(date(2026, 12, 14), time(21), time(9))
    assert e - s == timedelta(hours=12)


def test_dst_spring_forward_night_is_one_hour_shorter():
    # Israel moves clocks forward on Friday 27/03/2026 at 02:00
    s, e = shift_bounds(date(2026, 3, 26), time(20), time(8))
    assert (e.hour, elapsed(s, e)) == (8, timedelta(hours=11))


def test_dst_fall_back_night_is_one_hour_longer():
    # Israel moves clocks back on Sunday 25/10/2026 at 02:00
    s, e = shift_bounds(date(2026, 10, 24), time(20), time(8))
    assert (e.hour, elapsed(s, e)) == (8, timedelta(hours=13))
