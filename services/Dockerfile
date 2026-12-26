# One image for fetcher, matcher and api. Build from the repository root.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 UV_PROJECT_ENVIRONMENT=/app/venv
RUN pip install --no-cache-dir uv==0.11.32
WORKDIR /app/services
COPY services/pyproject.toml services/uv.lock ./
RUN uv sync --locked --no-dev --no-cache
COPY tools.yaml /app/tools.yaml
COPY services/common common
COPY services/fetcher fetcher
COPY services/matcher matcher
COPY services/api api
ENV PATH=/app/venv/bin:$PATH
USER 10001:10001
CMD ["uvicorn", "api.app:app", "--host", "0.0.0.0", "--port", "8000"]
