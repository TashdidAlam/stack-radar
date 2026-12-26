# One image for fetcher, matcher and api. Build from the repository root.
# python:3.13-slim
FROM python:3.13-slim@sha256:8ecf205d1da0963036b80808e1d91b2a92c6eb305ecf9e663b5b4934e33d0f1f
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
