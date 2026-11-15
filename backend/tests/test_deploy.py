import re
import subprocess
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
REPO = BACKEND.parent
DOCKERFILE = (BACKEND / "Dockerfile").read_text()


def local_copy_sources() -> list[str]:
    """Sources of COPY lines that read the build context (not another stage or image)."""
    sources = []
    for line in DOCKERFILE.splitlines():
        if line.startswith("COPY ") and "--from=" not in line:
            sources += line.split()[1:-1]
    return sources


def test_staged_space_has_every_file_the_dockerfile_copies(tmp_path):
    subprocess.run([REPO / "deploy" / "hf-space" / "stage.sh", tmp_path], check=True, capture_output=True)
    assert (tmp_path / "Dockerfile").read_text() == DOCKERFILE
    missing = [source for source in local_copy_sources() if not (tmp_path / source).exists()]
    assert missing == []
    assert not list(tmp_path.rglob("__pycache__"))


def test_space_card_port_matches_the_server_port():
    card = (REPO / "deploy" / "hf-space" / "README.md").read_text()
    assert re.search(r"^sdk: docker$", card, re.MULTILINE)
    app_port = re.search(r"^app_port: (\d+)$", card, re.MULTILINE).group(1)
    assert f'"--port", "{app_port}"' in DOCKERFILE
    assert f"EXPOSE {app_port}" in DOCKERFILE


def test_image_keeps_secrets_out_and_runs_as_non_root():
    ignored = (BACKEND / ".dockerignore").read_text().splitlines()
    assert ".env" in ignored and ".env.*" in ignored
    assert "." not in local_copy_sources()  # only named paths, never the whole context
    users = re.findall(r"^USER (\S+)$", DOCKERFILE, re.MULTILINE)
    assert users and users[-1] not in ("root", "0")
