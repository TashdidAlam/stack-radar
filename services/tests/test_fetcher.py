"""Rule 26: when the fetcher runs. And the signal of the refresh button."""

from datetime import UTC, datetime, timedelta

import pytest

from fetcher.__main__ import Listener, watch

START = datetime(2027, 1, 1, tzinfo=UTC)


class End(Exception):
    pass


def play(ticks, results=()):
    """Each tick is (seconds that pass, refresh asked). Returns the seconds of each run."""
    clock = START
    queue = list(ticks)
    results = list(results)
    runs = []

    def wait(seconds):
        nonlocal clock
        if not queue:
            raise End
        passed, asked = queue.pop(0)
        clock += timedelta(seconds=passed)
        return asked

    def run():
        runs.append((clock - START).total_seconds())
        return results.pop(0) if results else True

    with pytest.raises(End):
        watch(run, wait, lambda: clock)
    return runs


def test_at_the_start_and_then_every_hour():
    assert play([(60, False)] * 125) == [0, 3600, 7200]


def test_at_once_after_sleep_mode():
    # Asleep for 40 minutes, then one more minute for the network.
    assert play([(60, False), (2400, False), (60, False), (60, False)]) == [0, 2520]


def test_at_once_when_asked():
    assert play([(10, True), (60, False)]) == [0, 10]


def test_a_failed_run_is_tried_again_after_a_minute():
    assert play([(60, False), (60, False)], results=[False]) == [0, 60]


def test_the_signal_of_the_api_arrives(database, client):
    listener = Listener()
    assert listener(0) is False
    assert client.post("/api/refresh").status_code == 403
    assert listener(0.2) is False
    answer = client.post("/api/refresh", headers={"X-Stack-Radar": "refresh"})
    assert answer.status_code == 202
    assert answer.json()["due"] == 3
    assert listener(5) is True
    listener.conn.close()
