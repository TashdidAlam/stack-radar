"""Fetch one address with limits on time, size and redirects (rule 27)."""

import asyncio
import ipaddress
import logging
import socket
import urllib.request
import zlib
from dataclasses import dataclass

import httpx

TIMEOUT = 30.0
MAX_BYTES = 10 * 1024 * 1024
MAX_REDIRECTS = 3
USER_AGENT = "stack-radar/1.0"

log = logging.getLogger("download")


class Failure(Exception):
    """Why a source failed, as in docs/api.yaml."""

    def __init__(self, reason: str, detail: str = ""):
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason
        self.status: int | None = None


@dataclass
class Answer:
    not_modified: bool
    body: bytes
    etag: str | None
    last_modified: str | None


def download(url: str, headers: dict | None = None) -> Answer:
    try:
        return asyncio.run(_download(url, headers or {}))
    except Failure:
        raise
    except (TimeoutError, httpx.TimeoutException) as error:
        raise Failure("timeout") from error
    except zlib.error as error:
        raise Failure("unreadable", str(error)) from error
    except Exception as error:  # DNS, TLS, refused, broken protocol, bad address
        raise Failure("unreachable", f"{type(error).__name__}: {error}") from error


async def _public_address(url: httpx.URL) -> str:
    """The address a redirect leads to. It must not be in a private network."""
    loop = asyncio.get_running_loop()
    found = await loop.getaddrinfo(url.host, url.port or 443, type=socket.SOCK_STREAM)
    for *_, address in found:
        ip = ipaddress.ip_address(address[0])
        if not ip.is_global or ip.is_multicast:
            raise Failure("blocked_address", f"{url.host} is {ip}")
    return found[0][4][0]


def _uses_proxy(url: httpx.URL) -> bool:
    return url.scheme in urllib.request.getproxies() and not urllib.request.proxy_bypass(url.host)


async def _download(url: str, headers: dict) -> Answer:
    headers = {"User-Agent": USER_AGENT, "Accept-Encoding": "gzip", **headers}
    current = httpx.URL(url)
    origin = (current.host, current.port)
    async with asyncio.timeout(TIMEOUT), httpx.AsyncClient(timeout=TIMEOUT) as client:
        for hop in range(MAX_REDIRECTS + 1):
            target, extra, extensions = current, {}, {}
            # The configured address is trusted. Where it redirects to is not.
            if hop and (current.host, current.port) != origin:
                address = await _public_address(current)
                if not _uses_proxy(current):
                    # Connect to the address that was checked, not to a second lookup.
                    target = current.copy_with(host=address)
                    extra = {"Host": current.netloc.decode("ascii")}
                    extensions = {"sni_hostname": current.host}
            request = client.build_request(
                "GET", target, headers=headers | extra, extensions=extensions
            )
            response = await client.send(request, stream=True, follow_redirects=False)
            try:
                if response.status_code in (301, 302, 303, 307, 308):
                    location = response.headers.get("location")
                    if not location:
                        raise Failure("http_error", "redirect without an address")
                    current = current.join(location)
                    if current.scheme not in ("http", "https"):
                        raise Failure("blocked_address", f"redirect to {current.scheme}:")
                    continue
                if response.status_code == 304:
                    return _answer(response, b"", not_modified=True)
                if response.status_code != 200:
                    failure = Failure("http_error", f"status {response.status_code}")
                    failure.status = response.status_code
                    raise failure
                return _answer(response, await _body(response))
            finally:
                await response.aclose()
        raise Failure("too_many_redirects")


def _answer(response: httpx.Response, body: bytes, not_modified: bool = False) -> Answer:
    return Answer(
        not_modified,
        body,
        response.headers.get("etag"),
        response.headers.get("last-modified"),
    )


async def _body(response: httpx.Response) -> bytes:
    """The body, unpacked here so that a small download can't grow without limit."""
    encoding = response.headers.get("content-encoding", "identity").strip().lower()
    if encoding in ("gzip", "x-gzip", "deflate"):
        unpack = zlib.decompressobj(zlib.MAX_WBITS | 32)
    elif encoding in ("identity", ""):
        unpack = None
    else:
        raise Failure("unreadable", f"content encoding {encoding}")
    body = bytearray()
    received = 0
    async for chunk in response.aiter_raw():
        received += len(chunk)
        if unpack:
            chunk = unpack.decompress(chunk, MAX_BYTES + 1 - len(body))
        body += chunk
        if received > MAX_BYTES or len(body) > MAX_BYTES:
            raise Failure("too_large")
    return bytes(body)
