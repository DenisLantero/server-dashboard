"""Relay only Serverspace game requests on the SSH destination's loopback."""

import http.client
import json
from pathlib import Path
import ssl
import sys
import urllib.parse
from http.cookies import SimpleCookie


def relay(payload):
    folder = Path.home() / ".local/share/server-dashboard"
    context = ssl.create_default_context(cafile=str(folder / "cert.pem"))
    port = payload["port"]
    token = payload.get("session")

    def send(path, body=None):
        headers = {"X-Dashboard": "1", "Content-Type": "application/json",
                   "Origin": "https://127.0.0.1:" + str(port)}
        if token:
            headers["Cookie"] = "dashboard-session=" + token
        client = http.client.HTTPSConnection("127.0.0.1", port, context=context, timeout=16)
        try:
            client.request("GET" if body is None else "POST", "/api/" + path,
                           None if body is None else json.dumps(body).encode(), headers)
            reply = client.getresponse()
            cookie = SimpleCookie(reply.getheader("Set-Cookie", ""))
            return reply.status, json.loads(reply.read(2 * 1024 * 1024)), cookie
        finally:
            client.close()

    route = payload["route"]
    if route not in ("servers", "logs", "config", "action"):
        raise ValueError()
    path = route + "?" + urllib.parse.urlencode(dict(payload.get("params", {}), local="1"))
    status = 401
    if token:
        status, data, _ = send(path, payload.get("body"))
    if status == 401:
        token = None
        code, _, cookies = send("login", {"password": (folder / "password").read_text().strip()})
        if code != 200:
            raise ValueError()
        token = cookies["dashboard-session"].value
        status, data, _ = send(path, payload.get("body"))
    return {"status": status, "value": data, "session": token}


if __name__ == "__main__":
    print(json.dumps(relay(json.load(sys.stdin)), ensure_ascii=False))
