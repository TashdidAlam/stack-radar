# The services image with the tests, to run the 10,000-item test in a cluster.
ARG SERVICES_IMAGE
FROM ${SERVICES_IMAGE}
USER root
RUN uv sync --locked --no-cache
COPY services/tests tests
USER 10001:10001
