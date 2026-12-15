"""Termux:Boot supervisor. Keep credentials in Android Keystore and private pipes."""

import contextlib
import fcntl
import hmac
import ipaddress
import json
import os
from pathlib import Path
import re
import signal
import subprocess as sp
import sys
import time


ROOT = Path(__file__).resolve().parent
DATA = ROOT / "local"
PREFIX = Path(os.environ["PREFIX"])
BIN = ROOT / "runtime" / PREFIX.relative_to("/")
ENV = dict(os.environ, LD_LIBRARY_PATH=f"{BIN}/lib:{PREFIX}/lib")
ENVELOPE = DATA / "credentials.sealed"
ENABLE = ROOT / "enabled"
SOCKET = ROOT / "agent.sock"
PORT = 29080
stopping = False


def crypt(mode, data):
    if mode not in ("seal", "open") or not 1 <= len(data) <= 32768:
        raise ValueError()
    return sp.run(
        ["/system/bin/app_process", "/system/bin", "DashboardKeys", mode],
        input=data, capture_output=True, timeout=16, check=True,
        env=dict(os.environ, CLASSPATH=str(ROOT / "dashboard-keys.jar")),
    ).stdout


def install(address):
    # The private TLS key never touches disk in the clear.
    ip = ipaddress.IPv4Address(address)
    if not ip.is_private or ip.is_loopback or sys.stdin.isatty():
        raise ValueError()
    if ENABLE.exists() or ENVELOPE.exists() or (DATA / "cert.pem").exists():
        raise FileExistsError()
    entry = json.loads(sys.stdin.buffer.read(16385))
    if (set(entry) != {"loginDigest", "dsm"} or
            not re.fullmatch("[0-9a-f]{64}", entry["loginDigest"]) or
            not isinstance(entry["dsm"], dict)):
        raise ValueError()
    candidate = DATA / "cert.new"
    result = sp.run([
        BIN / "bin/openssl", "req", "-x509", "-newkey", "ec",
        "-pkeyopt", "ec_paramgen_curve:prime256v1", "-noenc",
        "-config", "/dev/null", "-keyout", "-", "-sha256", "-days", "365",
        "-subj", "/CN=Serverspace", "-addext",
        f"subjectAltName=IP:{ip},IP:127.0.0.1,DNS:localhost",
        "-addext", "basicConstraints=critical,CA:FALSE", "-addext",
        "extendedKeyUsage=serverAuth", "-out", candidate,
    ], env=ENV, capture_output=True, check=True, timeout=25)
    if b"PRIVATE KEY" not in result.stdout:
        raise ValueError()
    entry["tlsKey"] = result.stdout.decode("ascii")
    identity = DATA / "reader_ed25519"
    package = {"server": entry, "identity": identity.read_text("ascii") if identity.exists() else None}
    plain = json.dumps(package).encode()
    encrypted = crypt("seal", plain)
    if not hmac.compare_digest(plain, crypt("open", encrypted)):
        raise ValueError()
    with ENVELOPE.open("xb") as f:
        f.write(encrypted)
        f.flush()
        os.fsync(f.fileno())
    candidate.rename(DATA / "cert.pem")
    if package["identity"]:
        identity.unlink()
    print("Verified the sealed credentials and installed the certificate.")


def stop(*_):
    global stopping
    stopping = True


def running():
    return not stopping and ENABLE.is_file()


def pause(seconds):
    deadline = time.monotonic() + seconds
    while running() and time.monotonic() < deadline:
        time.sleep(0.5)


def finish(proc):
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=7)
        except sp.TimeoutExpired:
            proc.kill()
            proc.wait()


def load_identity(identity):
    SOCKET.unlink(missing_ok=True)
    env = dict(os.environ, SSH_AUTH_SOCK=str(SOCKET))
    agent = sp.Popen(["ssh-agent", "-D", "-a", str(SOCKET)], env=env,
                     stdin=sp.DEVNULL, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    try:
        for _ in range(50):
            if SOCKET.is_socket():
                break
            time.sleep(0.05)
        sp.run(["ssh-add", "-"], env=env, input=identity.encode("ascii"),
               capture_output=True, timeout=8, check=True)
        return agent
    except Exception:
        finish(agent)
        raise


def serve():
    bundle = json.loads(crypt("open", ENVELOPE.read_bytes()))
    agent = node = None
    env = dict(ENV, NODE_ENV="production", DASHBOARD_DATA_DIR=str(DATA),
               NEXT_TELEMETRY_DISABLED="1", DASHBOARD_SECRETS_STDIN="1",
               LISTEN_HOST="127.0.0.1", PORT=str(PORT), SSH_AUTH_SOCK=str(SOCKET))
    log = ROOT / "service.log"
    if log.exists() and log.stat().st_size > 512 * 1024:
        log.replace(ROOT / "service.previous.log")
    try:
        # A missing SSH agent affects the remote cards, never local login.
        retry = 0
        with log.open("ab") as output:
            while running():
                if bundle["identity"] and (agent is None or agent.poll() is not None) and time.monotonic() >= retry:
                    retry = time.monotonic() + 30
                    try:
                        agent = load_identity(bundle["identity"])
                    except (OSError, sp.SubprocessError):
                        print("SSH identity unavailable", file=sys.stderr, flush=True)
                if node is None:
                    node = sp.Popen(
                        [BIN / "bin/node", "--max-old-space-size=256", "server.mjs"],
                        cwd=ROOT / "current", env=env, stdin=sp.PIPE,
                        stdout=output, stderr=sp.STDOUT,
                    )
                    with node.stdin:
                        node.stdin.write(json.dumps(bundle["server"]).encode())
                if node.poll() is not None:
                    break
                pause(2)
    finally:
        finish(node)
        finish(agent)
        SOCKET.unlink(missing_ok=True)


def supervise():
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    with (ROOT / "service.lock").open("a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        lock.seek(0)
        lock.truncate()
        lock.write(str(os.getpid()))
        lock.flush()
        delay = 2
        while running():
            start = time.monotonic()
            try:
                serve()
            except Exception as exc:
                print("Startup failed", type(exc).__name__, file=sys.stderr, flush=True)
            if time.monotonic() - start > 120:
                delay = 2
            pause(delay)
            delay = min(delay * 2, 60)


if __name__ == "__main__":
    os.umask(0o077)
    for path in (ROOT, DATA):
        if path.is_symlink() or path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
            raise SystemExit("Service and data directories must be private")
    if sys.argv[1:] == ["run"]:
        supervise()
    elif len(sys.argv) == 3 and sys.argv[1] == "install":
        try:
            install(sys.argv[2])
        except Exception as exc:
            with contextlib.suppress(OSError):
                (DATA / "cert.new").unlink()
            raise SystemExit("Provisioning failed: " + type(exc).__name__) from None
    else:
        raise SystemExit("Expected run or install ADDRESS")
