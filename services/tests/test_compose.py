"""3a-19: no open database port, and nothing runs as root."""

from pathlib import Path

import yaml

ROOT = Path(__file__).parents[2]


def test_no_port_is_open_and_nothing_runs_as_root():
    services = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"]
    assert set(services) == {"db", "fetcher", "matcher", "api"}
    for service in services.values():
        assert "ports" not in service and "network_mode" not in service
    assert services["db"]["user"] == "postgres"
    lines = (ROOT / "services" / "Dockerfile").read_text().splitlines()
    users = [line.split()[1] for line in lines if line.startswith("USER ")]
    assert users and users[-1].split(":")[0] not in ("0", "root")
