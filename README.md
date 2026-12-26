# stack-radar

A news portal for security, AI and cloud news. You choose the tools you use, and it shows first what affects them. It uses no AI model. A team of AI agents builds it.

## Start

You need Docker with Compose. In the folder of this repository:

```
docker compose up --build
```

Then open http://localhost:8080.

To use another port, for example if Windows blocks 8080, set `WEB_PORT`. The address is then http://localhost:9080.

```
WEB_PORT=9080 docker compose up --build            # Linux, macOS
$env:WEB_PORT=9080; docker compose up --build      # Windows PowerShell
```

Or put the line `WEB_PORT=9080` in a file named `.env` next to `docker-compose.yml`. Git ignores this file.

## How it is built

The plan is in [docs/brief.md](docs/brief.md), the team in [.claude/agents](.claude/agents), and the way they work together in [CLAUDE.md](CLAUDE.md).
