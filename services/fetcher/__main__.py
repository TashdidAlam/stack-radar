"""python -m fetcher runs now and then every hour. With --once it does one run and ends."""

import argparse
import logging
import time

from common import tools
from fetcher.run import run_once

INTERVAL = 3600
RETRY = 60

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("fetcher")


def main() -> None:
    parser = argparse.ArgumentParser(prog="fetcher")
    parser.add_argument("--once", action="store_true", help="one run, then end")
    once = parser.parse_args().once
    known = tools.load()
    while True:
        started = time.monotonic()
        try:
            run_once(known)
            wait = INTERVAL - (time.monotonic() - started)
        except Exception:
            if once:
                raise  # exit code not 0
            log.exception("run failed, next try in %d seconds", RETRY)
            wait = RETRY
        if once:
            return
        time.sleep(max(0, wait))


if __name__ == "__main__":
    main()
