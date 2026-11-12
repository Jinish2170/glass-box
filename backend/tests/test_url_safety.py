import asyncio
import socket
import time

import pytest
from fastapi.testclient import TestClient

from app import url_safety
from app.errors import ScanStopped
from app.main import create_app
from app.url_safety import check_host, check_url, is_public_ip

PUBLIC_IP = "93.184.215.14"


def fake_resolver(table: dict[str, list[str]]):
    async def resolve(host: str, port: int) -> list[str]:
        if host not in table:
            raise socket.gaierror("not found")
        return table[host]

    return resolve


def check(raw: str, table: dict[str, list[str]] | None = None):
    table = table if table is not None else {"example.com": [PUBLIC_IP], "xn--caf-dma.com": [PUBLIC_IP]}
    return asyncio.run(check_url(raw, fake_resolver(table)))


def stop_reason(raw: str, table: dict[str, list[str]] | None = None) -> str:
    with pytest.raises(ScanStopped) as stopped:
        check(raw, table)
    return stopped.value.reason


@pytest.mark.parametrize(
    "raw, expected",
    [
        ("example.com", "https://example.com/"),
        ("  HTTP://Example.COM/about?x=1#top ", "http://example.com/about?x=1"),
        ("https://example.com:443/", "https://example.com/"),
        ("http://example.com:443/", "http://example.com:443/"),
        ("café.com", "https://xn--caf-dma.com/"),
        ("example.com/a b/café?q=x y", "https://example.com/a%20b/caf%C3%A9?q=x%20y"),
        ("example.com/already%20encoded", "https://example.com/already%20encoded"),
    ],
)
def test_public_urls_are_normalized(raw, expected):
    safe = check(raw)
    assert safe.url == expected
    assert safe.addresses == (PUBLIC_IP,)


@pytest.mark.parametrize(
    "raw",
    [
        "ftp://example.com",
        "file:///etc/passwd",
        "https://user:pw@example.com",
        "https://example.com:22",
        "https://example.com:8080",
    ],
)
def test_unsafe_urls_are_refused(raw):
    assert stop_reason(raw) == "unsafe_url"


@pytest.mark.parametrize("raw", ["", "   ", "https://", "javascript:alert(1)", "https://exa mple.com:99999"])
def test_malformed_urls_are_invalid(raw):
    assert stop_reason(raw) == "invalid_url"


@pytest.mark.parametrize(
    "ip",
    [
        "127.0.0.1",  # this machine
        "10.0.0.5",  # private networks
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",  # cloud metadata service
        "100.64.0.1",  # carrier-grade NAT
        "0.0.0.0",
        "224.0.0.1",  # multicast
        "::1",
        "fe80::1",
        "fc00::1",
        "::ffff:127.0.0.1",  # IPv4-mapped IPv6 form of 127.0.0.1
        "::ffff:169.254.169.254",
    ],
)
def test_hosts_resolving_to_non_public_ips_are_refused(ip):
    assert stop_reason("https://evil.example/", {"evil.example": [ip]}) == "unsafe_url"


def test_one_private_address_among_public_ones_is_refused():
    assert stop_reason("https://mixed.example/", {"mixed.example": [PUBLIC_IP, "10.0.0.1"]}) == "unsafe_url"


def test_unknown_host_is_not_found():
    assert stop_reason("https://no-such-site.example/", {}) == "not_found"


def test_slow_dns_counts_as_not_found(monkeypatch):
    monkeypatch.setattr(url_safety, "DNS_TIMEOUT_SECONDS", 0.05)

    async def hangs(host: str, port: int) -> list[str]:
        await asyncio.sleep(10)
        return [PUBLIC_IP]

    with pytest.raises(ScanStopped) as stopped:
        asyncio.run(check_url("https://slow.example/", hangs))
    assert stopped.value.reason == "not_found"


@pytest.mark.parametrize("ip", [PUBLIC_IP, "8.8.8.8", "2606:4700:4700::1111"])
def test_public_ips_are_allowed(ip):
    assert is_public_ip(ip)


@pytest.mark.parametrize("raw", ["http://localhost", "http://2130706433", "http://0x7f000001", "http://127.1"])
def test_real_resolver_never_allows_localhost_tricks(raw):
    # 2130706433, 0x7f000001 and 127.1 are other spellings of 127.0.0.1 that the system resolver understands.
    with pytest.raises(ScanStopped):
        asyncio.run(check_url(raw))


def test_scan_of_localhost_stops_with_a_clear_reason():
    with TestClient(create_app()) as client:
        job_id = client.post("/api/scans", json={"url": "http://localhost:80/admin"}).json()["job_id"]
        deadline = time.monotonic() + 5
        while (job := client.get(f"/api/scans/{job_id}").json())["status"] not in ("done", "failed"):
            assert time.monotonic() < deadline
            time.sleep(0.02)
    assert job["status"] == "done"
    assert job["result"]["outcome"] == "stopped"
    assert job["result"]["reason"] == "unsafe_url"
    assert "private network" in job["events"][-2]["message"]


def test_ip_addresses_are_checked_without_a_lookup():
    async def must_not_resolve(host: str, port: int) -> list[str]:
        raise AssertionError("an IP address needs no DNS lookup")

    assert asyncio.run(check_host("8.8.8.8", 443, must_not_resolve)) == ("8.8.8.8",)
    with pytest.raises(ScanStopped) as stopped:
        asyncio.run(check_host("127.0.0.1", 80, must_not_resolve))
    assert stopped.value.reason == "unsafe_url"
