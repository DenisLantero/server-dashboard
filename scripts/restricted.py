"""Forced command for a dashboard-only OpenSSH key on a Linux host."""

import fcntl
import json
import os
from pathlib import Path
import re
import runpy
import sys


HERE = Path(__file__).resolve().parent


def game_request(payload, port):
    # The key cannot choose a port, authenticate as a different user, or
    # address a second dashboard through a nested remote ID.
    if not port or payload.get("port") != port:
        raise ValueError()
    route = payload["route"]
    params = payload.get("params", {})
    body = payload.get("body")
    if route not in ("servers", "logs", "config", "action"):
        raise ValueError()
    if route == "servers":
        if params or body is not None:
            raise ValueError()
    else:
        ident = params["id"]
        if not re.fullmatch(r"[a-z0-9_-]+", ident) or set(params) - {"file", "id"}:
            raise ValueError()
        if "file" in params and not re.fullmatch(r"[0-9]+", params["file"]):
            raise ValueError()
        if body is not None and (route not in ("action", "config") or body.get("id") != ident):
            raise ValueError()
    return {"route": route, "params": params, "body": body, "port": port}


def games(port):
    raw = sys.stdin.buffer.read(1400001)
    if len(raw) > 1400000:
        raise ValueError()
    payload = game_request(json.loads(raw), port)
    relay = runpy.run_path(str(HERE / "games.py"))["relay"]
    # Keep the loopback session on this machine. A key holder only receives
    # the result of the fixed operation and never a reusable HTTP credential.
    with (HERE / ".session").open("a+", encoding="ascii") as cache:
        fcntl.flock(cache, fcntl.LOCK_EX)
        cache.seek(0)
        payload["session"] = cache.read(64)
        reply = relay(payload)
        session = reply.pop("session")
        if session != payload["session"]:
            cache.seek(0)
            cache.truncate()
            cache.write(session)
        return reply


def inventory_allowed(policy):
    # sshd supplies SSH_CONNECTION. The policy grants one source address a
    # fixed read-only sample, never a choice of CLI arguments or a shell.
    peer = os.environ.get("SSH_CONNECTION", "").split()
    return len(peer) == 4 and peer[0] == policy.get("dockerInventoryFrom")


def main():
    os.umask(0o077)
    os.environ.update(PATH="/usr/local/bin:/usr/bin:/bin", LC_ALL="C")
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    if command not in ("serverspace-sample", "serverspace-games"):
        sys.exit(64)
    policy = json.loads((HERE / "policy.json").read_text())
    if command == "serverspace-sample":
        collect = runpy.run_path(str(HERE / "probe.py"))["collect"]
        result = collect(False, inventory_allowed(policy), False, policy.get("ports", []), local_only=True)
    else:
        result = games(policy.get("gamesPort"))
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(65)
