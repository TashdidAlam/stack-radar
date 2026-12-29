# The services image with the tests, to run the 10,000-item test in a cluster.
ARG SERVICES_IMAGE
FROM ${SERVICES_IMAGE}
USER root
# The services image has neither pip nor uv. Both go into the system Python, not into
# the venv of the app, because "uv sync" would remove them from there.
ENV UV_PROJECT_ENVIRONMENT=/app/venv
RUN /usr/local/bin/python -m ensurepip && /usr/local/bin/python -m pip install --no-cache-dir uv==0.14.0
COPY services/pyproject.toml services/uv.lock ./
RUN uv sync --locked --no-cache
COPY services/tests tests
USER 10001:10001
