---
title: Glass Box API
emoji: 🔍
colorFrom: gray
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
short_description: Evidence-backed website audits (backend API)
---

# Glass Box API

Backend for Glass Box, a website-audit agent: every claim in a report comes with proof (screenshot, HTML, Lighthouse number).

- Health: `GET /api/health`
- Start a scan: `POST /api/scans` with `{"url": "https://example.com", "mode": "quick"}`
- Live progress (SSE): `GET /api/scans/{job_id}/events`
- Result: `GET /api/scans/{job_id}`

Source and deploy notes: `deploy/README.md` in the Glass Box repository.
