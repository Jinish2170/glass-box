"""Labelling sheet for the usefulness gold set: a small local page, one finding at a time, three yes/no answers.

    uv run python -m evals.label_server [--port 8848]

Open http://127.0.0.1:8848. Every answer is saved at once to evals/gold_labels.json, so closing the tab loses nothing
and reopening it resumes where you stopped. The rubric (evals/rubric.md) is shown on the page. Nothing here calls a
model; the judge's answers are never shown, so the labels stay independent of it.
"""

import argparse
import html
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
GOLD_SET = HERE / "gold_set.json"
GOLD_LABELS = HERE / "gold_labels.json"
RUBRIC = HERE / "rubric.md"
CRITERIA = ("correct", "relevant", "actionable")
_lock = threading.Lock()


def load_labels() -> dict[str, Any]:
    return json.loads(GOLD_LABELS.read_text()) if GOLD_LABELS.exists() else {}


def save_label(finding_id: str, answer: dict[str, Any]) -> dict[str, Any]:
    clean = {c: answer.get(c) for c in CRITERIA if answer.get(c) in (True, False)}
    clean["note"] = str(answer.get("note") or "")[:1000]
    with _lock:
        labels = load_labels()
        labels[finding_id] = clean
        GOLD_LABELS.write_text(json.dumps(labels, indent=2, ensure_ascii=False))
    return clean


PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Glass Box gold labels</title>
<style>
:root { color-scheme: dark; --bg:#0f1418; --card:#161d23; --line:#26313a; --text:#e8eef2; --muted:#9fb0bc; --yes:#3fbf8a; --no:#e06c6c; --accent:#6cc7e0; }
* { box-sizing: border-box; } body { margin:0; font:15px/1.5 system-ui, sans-serif; background:var(--bg); color:var(--text); }
main { max-width: 880px; margin: 0 auto; padding: 20px 16px 80px; }
header { display:flex; justify-content:space-between; align-items:baseline; gap:12px; flex-wrap:wrap; }
h1 { font-size:18px; margin:0; } .muted { color:var(--muted); } .bar { height:4px; background:var(--line); border-radius:2px; margin:10px 0 18px; }
.bar i { display:block; height:100%; background:var(--accent); border-radius:2px; }
details { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:10px 14px; margin-bottom:16px; }
details pre { white-space:pre-wrap; font:13px/1.5 ui-monospace, monospace; color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:18px; }
.meta { font:12px ui-monospace, monospace; color:var(--muted); letter-spacing:.04em; text-transform:uppercase; }
.title { font-size:19px; margin:8px 0 12px; } dl { margin:0; } dt { font:12px ui-monospace, monospace; color:var(--muted); margin-top:10px; }
dd { margin:2px 0 0; } .ev { font:12.5px/1.45 ui-monospace, monospace; background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:8px 10px; margin-top:6px; white-space:pre-wrap; word-break:break-word; }
.ev b { color:var(--accent); font-weight:500; } .ctx { color:var(--muted); }
.q { display:grid; grid-template-columns: 120px 1fr; gap:10px; align-items:center; margin-top:14px; }
.q span { font-weight:600; } .q div { display:flex; gap:8px; }
button { font:inherit; color:var(--text); background:transparent; border:1px solid var(--line); border-radius:6px; padding:7px 16px; cursor:pointer; }
button[aria-pressed="true"][data-v="yes"] { background:var(--yes); border-color:var(--yes); color:#06110c; }
button[aria-pressed="true"][data-v="no"] { background:var(--no); border-color:var(--no); color:#160606; }
textarea { width:100%; margin-top:14px; min-height:56px; font:inherit; color:var(--text); background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:8px; }
nav { display:flex; justify-content:space-between; margin-top:16px; gap:8px; } a { color:var(--accent); }
.saved { font-size:13px; color:var(--muted); min-height:20px; margin-top:8px; }
</style></head><body><main>
<header><h1>Glass Box · gold labels</h1><span class="muted" id="count"></span></header>
<div class="bar"><i id="progress"></i></div>
<details><summary>Rubric (read once; keys: 1/2/3 then y/n, ←/→ to move)</summary><pre>__RUBRIC__</pre></details>
<section class="card" id="card"></section>
<nav><button id="prev">← Previous</button><button id="next">Next unlabelled →</button></nav>
<div class="saved" id="saved"></div>
</main>
<script>
const FINDINGS = __FINDINGS__;
let labels = __LABELS__;
const CRITERIA = ["correct", "relevant", "actionable"];
let i = Math.max(0, FINDINGS.findIndex(f => !done(f.id)));
let focusQ = 0;
function done(id) { const l = labels[id]; return l && CRITERIA.every(c => l[c] === true || l[c] === false); }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function render() {
  const f = FINDINGS[i], l = labels[f.id] || {};
  const n = FINDINGS.filter(x => done(x.id)).length;
  document.getElementById("count").textContent = `${i + 1} of ${FINDINGS.length} · ${n} labelled`;
  document.getElementById("progress").style.width = `${(100 * n) / FINDINGS.length}%`;
  document.getElementById("card").innerHTML = `
    <div class="meta">${esc(f.site)} · ${esc(f.type)} · ${esc(f.area)} · <a href="${esc(f.url)}" target="_blank" rel="noopener">open site ↗</a></div>
    <div class="title">${esc(f.title)}</div>
    <dl><dt>IMPACT</dt><dd>${esc(f.impact)}</dd><dt>FIX</dt><dd>${esc(f.fix)}</dd>
    <dt>CITED EVIDENCE</dt><dd>${f.evidence.map(e => `<div class="ev"><b>${esc(e.ref)}</b>\n${esc(e.value)}${e.context ? `\n<span class="ctx">in: ${esc(e.context)}</span>` : ""}</div>`).join("")}</dd></dl>
    ${CRITERIA.map((c, k) => `<div class="q"><span>${k + 1}. ${c[0].toUpperCase() + c.slice(1)}</span><div>
      <button data-c="${c}" data-v="yes" aria-pressed="${l[c] === true}">Yes</button>
      <button data-c="${c}" data-v="no" aria-pressed="${l[c] === false}">No</button></div></div>`).join("")}
    <textarea id="note" placeholder="Note (optional): why, or what is borderline">${esc(l.note || "")}</textarea>`;
  document.querySelectorAll("button[data-c]").forEach(b => b.onclick = () => answer(b.dataset.c, b.dataset.v === "yes"));
  document.getElementById("note").onchange = e => save({ note: e.target.value });
}
async function save(part) {
  const f = FINDINGS[i];
  const body = { ...(labels[f.id] || {}), ...part };
  const r = await fetch("/label", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: f.id, answer: body }) });
  document.getElementById("saved").textContent = r.ok ? "Saved" : "Not saved: is the label server still running?";
  if (r.ok) labels[f.id] = await r.json();
}
async function answer(c, v) { await save({ [c]: v }); render(); }
function move(d) { i = Math.min(FINDINGS.length - 1, Math.max(0, i + d)); focusQ = 0; render(); }
document.getElementById("prev").onclick = () => move(-1);
document.getElementById("next").onclick = () => { const j = FINDINGS.findIndex((f, k) => k > i && !done(f.id)); i = j < 0 ? Math.min(i + 1, FINDINGS.length - 1) : j; render(); };
document.addEventListener("keydown", e => {
  if (e.target.tagName === "TEXTAREA") return;
  if (e.key >= "1" && e.key <= "3") focusQ = Number(e.key) - 1;
  else if (e.key === "y" || e.key === "n") answer(CRITERIA[focusQ], e.key === "y").then(() => { focusQ = Math.min(2, focusQ + 1); });
  else if (e.key === "ArrowRight") move(1);
  else if (e.key === "ArrowLeft") move(-1);
});
render();
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, kind: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 (http.server's naming)
        if self.path not in ("/", "/index.html"):
            return self._send(404, b"not found", "text/plain")
        findings = json.loads(GOLD_SET.read_text())["findings"]
        page = (
            PAGE.replace("__RUBRIC__", html.escape(RUBRIC.read_text()))
            .replace("__FINDINGS__", json.dumps(findings, ensure_ascii=False).replace("</", "<\\/"))
            .replace("__LABELS__", json.dumps(load_labels(), ensure_ascii=False).replace("</", "<\\/"))
        )
        self._send(200, page.encode(), "text/html; charset=utf-8")

    def do_POST(self) -> None:  # noqa: N802
        if self.path != "/label":
            return self._send(404, b"not found", "text/plain")
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        ids = {f["id"] for f in json.loads(GOLD_SET.read_text())["findings"]}
        if body.get("id") not in ids:
            return self._send(400, b"unknown finding id", "text/plain")
        saved = save_label(body["id"], body.get("answer") or {})
        self._send(200, json.dumps(saved).encode(), "application/json")

    def log_message(self, *args: Any) -> None:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--port", type=int, default=8848)
    port = parser.parse_args().port
    print(f"Labelling sheet: http://127.0.0.1:{port}  (labels save to {GOLD_LABELS})")
    ThreadingHTTPServer(("127.0.0.1", port), Handler).serve_forever()


if __name__ == "__main__":
    main()
