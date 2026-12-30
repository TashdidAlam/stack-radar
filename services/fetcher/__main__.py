"""python -m fetcher runs now, then every hour, after sleep mode and when the API asks.

With --once it does one run and ends.
"""

import argparse
import logging
import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import psycopg

from common import db, tools
from fetcher.run import run_once

INTERVAL = timedelta(hours=1)
RETRY = timedelta(minutes=1)
TICK = 60  # seconds between two looks at the clock
SLEPT = timedelta(minutes=5)  # a tick that took this long means the computer was asleep

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("fetcher")


class Listener:
    """Waits for the signal of the API (NOTIFY refresh)."""

    def __init__(self):
        self.conn: psycopg.Connection | None = None

    def __call__(self, seconds: float) -> bool:
        """True as soon as a refresh is asked for, False after `seconds`."""
        started = time.monotonic()
        try:
            if self.conn is None or self.conn.closed:
                self.conn = db.connect()
                self.conn.execute("LISTEN refresh")
            asked = False
            for _ in self.conn.notifies(timeout=seconds, stop_after=1):
                asked = True
            return asked
        except (psycopg.Error, OSError):
            log.warning("can't listen for a refresh", exc_info=True)
            if self.conn is not None:
                self.conn.close()
            self.conn = None
            time.sleep(max(0, seconds - (time.monotonic() - started)))
            return False


def watch(run: Callable[[], bool], wait: Callable[[float], bool], now: Callable[[], datetime]):
    """Call `run` when it is time. It returns False if it failed. Never ends.

    The time comes from the wall clock: it goes on while the computer sleeps.
    """
    next_run = now()
    asked = False
    while True:
        if asked or now() >= next_run:
            started = now()
            next_run = started + (INTERVAL if run() else RETRY)
        before = now()
        asked = wait(TICK)
        if now() - before > SLEPT:
            wait(TICK)  # the network needs a moment after sleep mode
            asked = True


def main() -> None:
    parser = argparse.ArgumentParser(prog="fetcher")
    parser.add_argument("--once", action="store_true", help="one run, then end")
    once = parser.parse_args().once
    known = tools.load()
    if once:
        run_once(known)  # an error gives an exit code that is not 0
        return

    def run() -> bool:
        try:
            run_once(known)
        except Exception:
            log.exception("run failed, next try in %d seconds", RETRY.total_seconds())
            return False
        return True

    listener = Listener()
    listener(0)  # listen from the start, so a signal during the first run is not lost
    watch(run, listener, lambda: datetime.now(UTC))


if __name__ == "__main__":
    main()
