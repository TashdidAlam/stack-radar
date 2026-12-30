"""python -m matcher: match pending items, and keep the facts up to date."""

import logging
import threading
import time

from common import config, db, tools
from matcher import facts
from matcher.queue import process_one, rematch

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)
log = logging.getLogger("matcher")


def forever(name: str, step) -> None:
    """Run step(conn) again and again, with a new connection after an error."""
    sources = config.sources()
    while True:
        try:
            with db.connect() as conn:
                # A copy that hangs must not keep its item and the lock.
                conn.execute("SET idle_in_transaction_session_timeout = '60s'")
                db.prepare(conn, sources)
                while True:
                    if not step(conn):
                        time.sleep(1)
        except Exception:
            log.exception("%s: trying again in 5 seconds", name)
            time.sleep(5)


def main() -> None:
    known = tools.load()
    sources = config.sources()
    # Facts run beside the queue: a slow source must not hold up new stories.
    threading.Thread(
        target=forever,
        args=("facts", lambda conn: facts.update(conn, sources)),
        daemon=True,
    ).start()
    if "cve" in sources:
        # Their own thread: thousands of records must not wait for NVD's slow answers.
        threading.Thread(
            target=forever,
            args=("records", lambda conn: facts.update_record(conn, sources["cve"])),
            daemon=True,
        ).start()
    rematched = False

    def step(conn) -> bool:
        nonlocal rematched
        if not rematched:
            log.info("tools of stored items found again, %d changed", rematch(conn, known))
            rematched = True
        return process_one(conn, known)

    log.info("waiting for items")
    forever("queue", step)


if __name__ == "__main__":
    main()
