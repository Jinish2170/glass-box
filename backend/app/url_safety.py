"""Step 0 of a scan: only public web addresses may be visited (DESIGN.md section 4).

Blocks server-side request forgery (SSRF): tricking our server into opening addresses only it can reach,
such as services on localhost or the cloud metadata address 169.254.169.254.
Call `check_url` before every request, including each redirect hop. The browser proxy (gate_proxy.py) calls
`check_host` for every connection the browser opens.
"""

import asyncio
import ipaddress
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import quote, urlsplit, urlunsplit

from .errors import ScanStopped

ALLOWED_SCHEMES = ("http", "https")
ALLOWED_PORTS = (80, 443)
DNS_TIMEOUT_SECONDS = 5.0
URL_SAFE_CHARS = "/%:@!$&'()*+,;=-._~"  # characters allowed unescaped in a path (RFC 3986)

Resolver = Callable[[str, int], Awaitable[list[str]]]


@dataclass(frozen=True)
class SafeUrl:
    url: str  # normalized, e.g. "https://example.com/"
    host: str
    port: int
    addresses: tuple[str, ...]  # the public IPs the host resolved to


async def system_resolver(host: str, port: int) -> list[str]:
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    # Keep the system's order: it puts the address family that works best on this machine first (RFC 6724).
    return list(dict.fromkeys(info[4][0] for info in infos))


def is_public_ip(address: str) -> bool:
    ip = ipaddress.ip_address(address.split("%", 1)[0])  # drop an IPv6 zone id such as "fe80::1%eth0"
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped  # "::ffff:127.0.0.1" is really 127.0.0.1
    return ip.is_global and not ip.is_multicast


async def check_url(raw: str, resolve: Resolver = system_resolver) -> SafeUrl:
    url, host, port = _normalize(raw)
    return SafeUrl(url, host, port, await check_host(host, port, resolve))


async def check_host(host: str, port: int, resolve: Resolver = system_resolver) -> tuple[str, ...]:
    """Return the public IPs to connect to for `host`, or stop if the port or any address is not allowed."""
    if port not in ALLOWED_PORTS:
        raise ScanStopped("unsafe_url", "Only standard web ports (80 and 443) can be scanned.")
    try:
        addresses = [str(ipaddress.ip_address(host))]  # already an IP address: nothing to look up
    except ValueError:
        try:
            async with asyncio.timeout(DNS_TIMEOUT_SECONDS):
                addresses = await resolve(host, port)
        except (socket.gaierror, ValueError, TimeoutError):  # ValueError includes UnicodeError (bad names)
            addresses = []
    if not addresses:
        raise ScanStopped("not_found", f"We couldn't find a website at {host}. Check the address and try again.")
    # Every address must be public: if a name points to both a public and a private IP,
    # the connection could end up on the private one.
    if not all(is_public_ip(address) for address in addresses):
        raise ScanStopped("unsafe_url", "This address points to a private network, so it can't be scanned.")
    return tuple(addresses)


def _normalize(raw: str) -> tuple[str, str, int]:
    invalid = ScanStopped("invalid_url", "That doesn't look like a valid website address.")
    text = raw.strip()
    if "://" not in text:
        text = "https://" + text
    try:
        parts = urlsplit(text)
        explicit_port = parts.port
    except ValueError:
        raise invalid from None

    scheme = parts.scheme.lower()
    if scheme not in ALLOWED_SCHEMES:
        raise ScanStopped("unsafe_url", "Only http and https websites can be scanned.")
    if parts.username is not None or parts.password is not None:
        raise ScanStopped("unsafe_url", "Addresses containing login details can't be scanned.")
    if not parts.hostname:
        raise invalid
    try:
        host = parts.hostname.encode("idna").decode("ascii")  # "café.com" -> "xn--caf-dma.com"
    except UnicodeError:
        raise invalid from None

    default_port = 443 if scheme == "https" else 80
    port = explicit_port or default_port  # checked against ALLOWED_PORTS in check_host
    netloc = f"[{host}]" if ":" in host else host
    if port != default_port:
        netloc += f":{port}"
    path = quote(parts.path or "/", safe=URL_SAFE_CHARS)  # "/a b" -> "/a%20b"; existing %XX escapes are kept
    query = quote(parts.query, safe=URL_SAFE_CHARS + "?")
    return urlunsplit((scheme, netloc, path, query, "")), host, port
