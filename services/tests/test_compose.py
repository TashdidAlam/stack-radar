"""3a-19 and 3b-16: only the web port is open, and nothing runs as root."""

from pathlib import Path

import yaml

ROOT = Path(__file__).parents[2]


def test_only_the_web_port_is_open_and_nothing_runs_as_root():
    services = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"]
    assert set(services) == {"db", "fetcher", "matcher", "api", "web"}
    for name, service in services.items():
        assert "network_mode" not in service
        assert ("ports" in service) == (name == "web")
        # db has no Dockerfile of ours. The others must not override its USER.
        assert service.get("user") == ("postgres" if name == "db" else None)
    assert services["web"]["ports"] == ["127.0.0.1:${WEB_PORT:-8080}:8080"]
    for folder in ("services", "web"):
        lines = (ROOT / folder / "Dockerfile").read_text().splitlines()
        final = max(i for i, line in enumerate(lines) if line.startswith("FROM "))
        users = [line.split()[1] for line in lines[final:] if line.startswith("USER ")]
        assert users and users[-1].split(":")[0] not in ("0", "root")


def test_every_container_is_held_down_like_in_the_chart():
    services = yaml.safe_load((ROOT / "docker-compose.yml").read_text())["services"]
    for service in services.values():
        assert service["read_only"] is True
        assert service["cap_drop"] == ["ALL"]
        assert service["security_opt"] == ["no-new-privileges:true"]
        assert service["memswap_limit"] == service["mem_limit"]
        assert service["logging"]["options"] == {"max-size": "10m", "max-file": "3"}
    assert "@sha256:" in services["db"]["image"]
