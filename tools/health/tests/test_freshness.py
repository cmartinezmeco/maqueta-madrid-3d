"""Freshness worked out from the ingestion log (RNF-4)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from freshness import Round, check_at, checks, fresh_share  # noqa: E402


def every_20_s(count, start=8.0, outcome="ok"):
    """Rounds 5 s after each publication."""
    return [Round(start + i * 20, outcome, int(start + i * 20 - 5)) for i in range(count)]


def test_the_visitor_gets_the_last_data_saved():
    rounds = every_20_s(10)
    # The round of 188 s is not saved yet at 190: the one of 168 counts.
    assert check_at(rounds, 190).age == 190 - 163
    assert check_at(rounds, 191).age == 191 - 183


def test_a_day_without_problems_is_always_fresh():
    results = checks(every_20_s(4320, start=-592.0), 0, 3600)
    assert len(results) == 12
    assert fresh_share(results) == 1.0


def test_old_data_are_renfes_when_every_round_ran_and_got_nothing_new():
    rounds = every_20_s(5) + [Round(108 + i * 20, "renfe_error", None) for i in range(5)]
    old = check_at(rounds, 195)
    assert old.age == 195 - 83
    assert old.renfe
    assert fresh_share([old, check_at(rounds, 95)]) == 1.0


def test_old_data_are_ours_when_rounds_are_missing_or_could_not_save():
    assert not check_at(every_20_s(5), 195).renfe
    failed = every_20_s(5) + [Round(108 + i * 20, "own_error", None) for i in range(5)]
    assert not check_at(failed, 195).renfe
    assert fresh_share([check_at(failed, 195), check_at(failed, 95)]) == 0.5


def test_no_data_at_all_is_not_fresh():
    nothing = check_at([], 100)
    assert nothing.age is None
    assert fresh_share([nothing]) == 0.0
