# Deploying Glass Box

Backend on Hugging Face Spaces (Docker), frontend on Vercel. PRODUCT_PLAN.md M8, DESIGN.md section 12.

## Backend image

`backend/Dockerfile`, built with `backend/` as the context:

- Python 3.12 (Debian 13 slim) with the locked dependencies from `uv.lock` (no dev group).
- Playwright Chromium: the headless shell for page visits and full Chromium for Lighthouse, plus their OS packages.
- Node 24 (binary only) and Lighthouse from `lighthouse/package-lock.json`.
- Runs as `user` (uid 1000, what Spaces expects), `uvicorn app.main:app` on port 7860.
- No secrets in the image. `.dockerignore` keeps out `.env`, `.venv`, `node_modules`, `results`, tests and evals; the Dockerfile copies only `app/` and the manifests.

Local run:

```bash
docker build -t glass-box-backend backend
docker run --rm -p 127.0.0.1:8814:7860 -e FRONTEND_ORIGIN=http://localhost:3000 glass-box-backend
curl http://127.0.0.1:8814/api/health
```

On a slow link, the browser downloads (about 340 MB) can come from a mirror with the same layout as Playwright's CDN: `--build-arg PLAYWRIGHT_DOWNLOAD_HOST=http://<mirror>`. Left unset, Playwright downloads from its own CDN.

`backend/scripts/smoke_container.py` checks a running container end to end (health, a real Quick scan over SSE, screenshot download, non-root user, Chromium launch).

## Hugging Face Space

1. Create a Space with the Docker SDK and clone it: `git clone https://huggingface.co/spaces/<owner>/<space>`.
2. Stage the backend into it: `deploy/hf-space/stage.sh <path to the clone>`. The script refuses any target that is not a git checkout with `sdk: docker` in its README.md, so it cannot overwrite this repo. It copies `deploy/hf-space/README.md` (the Space card with `sdk: docker` and `app_port: 7860`), the Dockerfile and the backend sources. It does not commit or push.
3. Review the diff in the clone, then commit and push. The Space builds the image itself.
4. In the Space settings, add:

| Name | Kind | Value |
|---|---|---|
| `FRONTEND_ORIGIN` | variable | The Vercel production origin, e.g. `https://glass-box.vercel.app` (scheme + host, no trailing slash). Several origins may be given, comma separated. |
| `FRONTEND_ORIGIN_REGEX` | variable | Optional. A pattern for Vercel preview origins, matched against the whole origin, e.g. `https://glass-box-[a-z0-9]+-<team>\.vercel\.app`. |
| `PAGESPEED_API_KEY` | secret | Optional. Without it the speed check runs Lighthouse in the container. |

Secrets reach the container as environment variables at run time. They are never written into the image or the repo.

The API is then at `https://<owner>-<space>.hf.space`.

Client IP: uvicorn reads `X-Forwarded-For` only from proxies listed in `FORWARDED_ALLOW_IPS` (default `127.0.0.1,::1`). Behind the Space's proxy, the client address the app sees is therefore the proxy's. Do not set it to `*`: uvicorn then takes the leftmost entry, which the client can forge. Before per-IP rate limits ship (M7), measure the proxy's addresses on the first deploy and set `FORWARDED_ALLOW_IPS` to them. UNVERIFIED until then.

Free-tier CPU, RAM and sleep behaviour are UNVERIFIED for this workload; measure them on the first deploy (PRODUCT_PLAN.md section 8).

## Vercel (frontend)

- Import the repo; the framework preset is Next.js and the root directory is the repo root.
- Environment variable `NEXT_PUBLIC_API_URL` = the Space URL, e.g. `https://<owner>-<space>.hf.space`. `NEXT_PUBLIC_` values are inlined at build time, so redeploy after changing it.
- Set the backend's `FRONTEND_ORIGIN` to the Vercel production origin, and `FRONTEND_ORIGIN_REGEX` to cover preview deployments.
- `src/lib/api.ts` still calls the old `/api/auditor/scan` route and falls back to `http://localhost:8000`. M5 replaces it with `POST /api/scans` and SSE; until then the deployed frontend cannot reach the new API.
- The root `Dockerfile` runs the frontend in dev mode and is not used by Vercel.

## Chromium sandbox

Chromium runs without its sandbox (Playwright's default), as the non-root `user`. A browser exploit would run as that user, with the Space's secrets in its environment. DESIGN.md section 14 tracks the decision.
