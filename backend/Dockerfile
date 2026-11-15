# Glass Box backend for Hugging Face Spaces (Docker SDK). Build context: backend/.
# API keys are not in the image: the Space passes its secrets in as environment variables at run time.

ARG PYTHON_IMAGE=python:3.12-slim-trixie

FROM node:24-trixie-slim AS lighthouse
WORKDIR /lighthouse
COPY lighthouse/package.json lighthouse/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM ${PYTHON_IMAGE} AS python-deps
RUN pip install --no-cache-dir uv==0.12.7
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
# The cache mount keeps downloaded wheels between builds without adding them to the image.
RUN --mount=type=cache,target=/root/.cache/uv uv sync --locked --no-dev --no-install-project

FROM ${PYTHON_IMAGE}
ENV PYTHONUNBUFFERED=1 \
    PATH=/app/.venv/bin:$PATH \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
COPY --from=python-deps /app/.venv /app/.venv
# Optional mirror for the browser downloads. Unset (the default), Playwright uses its own CDN.
ARG PLAYWRIGHT_DOWNLOAD_HOST
# Playwright's own bundled Node needs libatomic1, which the slim image lacks; without it the CLI can't even start.
# Then both builds: the headless shell for page visits, full Chromium for Lighthouse (the shell doesn't paint for it).
RUN apt-get update \
    && apt-get install -y --no-install-recommends libatomic1 \
    && playwright install --with-deps chromium \
    && rm -rf /var/lib/apt/lists/* /var/cache/apt/archives/* \
    && useradd --create-home --uid 1000 user
# Lighthouse 13 needs Node >= 22.19; only the binary is needed at run time.
COPY --from=lighthouse /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY --from=lighthouse /lighthouse/node_modules lighthouse/node_modules
COPY app app
USER user
EXPOSE 7860
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
