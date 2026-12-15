"""Send a generated login digest and optional DSM credentials over verified SSH."""

import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import subprocess
import sys


def private(path):
    if (path.is_symlink() or not path.is_file() or path.stat().st_uid != os.getuid()
            or path.stat().st_mode & 0o077):
        raise PermissionError("Expected owner-only input")
    return path.read_bytes()


def provision(alias, address, directory, names):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]*", alias):
        raise ValueError("Invalid SSH alias")
    ip = ipaddress.IPv4Address(address)
    if not ip.is_private or ip.is_loopback:
        raise ValueError("Expected a LAN address")
    password = private(directory / "password").strip()
    if not re.fullmatch(rb"[A-Za-z0-9_-]{24,}", password):
        raise ValueError("Use the random password from npm run setup")
    dsm = {}
    for name in names:
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", name):
            raise ValueError("Invalid NAS id")
        entry = json.loads(private(directory / (name + ".dsm.json")))
        if set(entry) != {"account", "password"} or not all(
            isinstance(entry[key], str) and 1 <= len(entry[key]) <= limit
            for key, limit in (("account", 128), ("password", 1024))
        ):
            raise ValueError("Invalid DSM configuration")
        dsm[name] = entry
    data = {"loginDigest": hashlib.sha256(password).hexdigest(), "dsm": dsm}
    subprocess.run(
        ["ssh", "-T", "-oBatchMode=yes", "-oStrictHostKeyChecking=yes",
         "-oForwardAgent=no", "-oClearAllForwardings=yes", "--", alias,
         f"cd ~/server/serverspace && python3 -IB service.py install {ip}"],
        input=json.dumps(data).encode(), check=True,
    )


if __name__ == "__main__":
    if len(sys.argv) < 4:
        raise SystemExit("Expected PHONE_ALIAS LAN_IP DATA_DIR [NAS_ID ...]")
    try:
        provision(sys.argv[1], sys.argv[2], Path(sys.argv[3]), sys.argv[4:])
    except Exception as exc:
        raise SystemExit("Provisioning failed: " + type(exc).__name__) from None
