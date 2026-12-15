"""One read-only sample, via Python stdin or the restricted SSH helper."""

import concurrent.futures
import json
import os
import platform
import re
import shutil
import socket
import subprocess
import sys
import time
from collections import Counter
from pathlib import Path


def read(path, size=131072):
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            return f.read(size).strip()
    except OSError:
        return ""


def command(*args, timeout=2):
    try:
        result = subprocess.run(
            args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, env=dict(os.environ, LC_ALL="C", SYSTEMD_COLORS="0"),
            timeout=timeout, check=True,
        )
        return result.stdout.decode("utf-8", "replace").strip()
    except (OSError, subprocess.SubprocessError):
        return None


def number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def memory():
    fields = {k: int(v) * 1024 for k, v in
              re.findall(r"^(\w+):\s+(\d+) kB", read("/proc/meminfo"), re.M)}

    def capacity(key, available):
        total, free = fields.get(key), fields.get(available)
        if total and free is not None and 0 <= free <= total:
            return {"total": total, "used": total - free}

    return capacity("MemTotal", "MemAvailable"), capacity("SwapTotal", "SwapFree")


def volumes(android):
    paths = [os.path.expanduser("~")] if android else ["/"]
    if not android:
        for line in read("/proc/self/mounts", 524288).splitlines():
            cols = line.split()
            if len(cols) < 3 or not cols[0].startswith("/dev/"):
                continue
            path = cols[1].replace(r"\040", " ")
            if not path.startswith(("/snap/", "/var/lib/docker/", "/boot", "/run/")):
                paths.append(path)
    out, devices = [], set()
    for path in paths[:64]:
        try:
            dev = os.stat(path).st_dev
            if dev in devices:
                continue
            fs = os.statvfs(path)
            if fs.f_blocks:
                devices.add(dev)
                out.append({"path": "/data" if android else path[:240],
                            "total": fs.f_blocks * fs.f_frsize,
                            "used": (fs.f_blocks - fs.f_bfree) * fs.f_frsize,
                            "status": None})
        except OSError:
            pass
    return out


def android_processes():
    # Android restricts /proc to this UID. Never read or transmit command arguments.
    ticks, names = {}, Counter()
    for p in Path("/proc").glob("[0-9]*"):
        try:
            if p.stat().st_uid != os.getuid():
                continue
            rest = read(p / "stat").rsplit(")", 1)[-1].split()
            ticks[(p.name, rest[19])] = int(rest[11]) + int(rest[12])
            name = read(p / "comm", 64)
            if name:
                names[name] += 1
        except (OSError, IndexError, ValueError):
            pass
    return ticks, names


def cpu_times():
    first = read("/proc/stat", 512).split("\n")[0].split()
    if len(first) >= 9 and first[0] == "cpu":
        return list(map(int, first[1:9]))


def network():
    # Sum hardware interfaces only. Exclude bridges, loopback and Docker veth pairs.
    counters = {}
    for line in read("/proc/net/dev").splitlines()[2:]:
        name, _, data = line.strip().partition(":")
        fields = data.split()
        if len(fields) >= 9 and (Path("/sys/class/net") / name / "device").exists():
            counters[name] = (int(fields[0]), int(fields[8]))
    return counters


def usage(count, android):
    start = time.monotonic()
    before = cpu_times()
    old = android_processes()[0] if android and not before else None
    net = network()
    time.sleep(0.42)
    after = cpu_times()
    end_net = network()
    duration = time.monotonic() - start
    cpu, rates = None, None
    if before and after:
        delta = [y - x for x, y in zip(before, after)]
        total = sum(delta)
        if total > 0 and min(delta) >= 0:
            cpu = 100 * (1 - (delta[3] + delta[4]) / total)
    elif old and count:
        current, _ = android_processes()
        shared = current.keys() & old.keys()
        if shared:
            ticks = sum(current[k] - old[k] for k in shared)
            cpu = 100 * ticks / (os.sysconf("SC_CLK_TCK") * count * duration)
    if net and net.keys() == end_net.keys():
        delta = [sum(end_net[k][i] - net[k][i] for k in net) for i in [0, 1]]
        if min(delta) >= 0:
            rates = dict(zip(["rx", "tx"], (round(d / duration) for d in delta)))
    return (round(max(0, min(cpu, 100)), 1) if cpu is not None else None,
            "termux" if android and not before else "system", rates)


def service(name, description, scope, state):
    return {"name": name[:240], "description": description[:320], "scope": scope, "state": state}


def units(scope):
    args = ["systemctl"]
    if scope == "user":
        args += ["--user"]
    data = command(*args, "list-units", "--type=service", "--all", "--plain",
                   "--no-legend", "--no-pager", "--full")
    if data is None:
        return None
    rows = []
    for line in data.splitlines():
        cols = line.split(None, 4)
        if len(cols) < 4 or cols[1] == "not-found":
            continue
        name, _, active, sub = cols[:4]
        state = "running" if sub == "running" else active
        if state not in ("running", "active", "inactive", "failed"):
            state = "pending"
        rows.append(service(name, cols[4] if len(cols) == 5 else "", scope, state))
    return rows[:1200]


def android_services(gateway):
    _, names = android_processes()
    rows = [service(name, "Processi visibili: %s" % count, "termux", "running")
            for name, count in sorted(names.items())]
    if gateway:
        try:
            data = json.loads(read(Path.home() / ".config/tenda-usb/status.json"))
            fresh = -5 <= time.time() - data["time"] < 20
            for key, name in (("active", "Gateway USB"), ("verified", "Tunnel VPN"),
                              ("wired_apps", "Wired Termux"), ("nas_recent", "Heartbeat NAS")):
                state = ("running" if data[key] else "failed") if fresh else "unknown"
                rows.append(service(name, "Stato del gateway", "termux", state))
        except (ValueError, KeyError, TypeError):
            rows.append(service("Gateway USB", "Stato non disponibile", "termux", "unknown"))
    return rows


def port_open(port):
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.8):
            return True
    except OSError:
        return False


def size_bytes(text):
    match = re.fullmatch(r"([\d.]+)\s*([kKMGT]?)(i?)B", text.strip())
    if not match:
        return None
    base = 1024 if match[3] else 1000
    return round(float(match[1]) * base ** " KMGT".index(match[2].upper() or " "))


def docker(local_only=False):
    sockets = [Path("/var/run/docker.sock"), Path("/run/user") / str(os.getuid()) / "docker.sock",
               Path.home() / ".docker/run/docker.sock", Path.home() / ".docker/desktop/docker.sock"]
    if os.environ.get("PREFIX"):
        sockets.append(Path(os.environ["PREFIX"]) / "var/run/docker.sock")
    local = next((p for p in sockets if p.is_socket()), None)
    if not shutil.which("docker"):
        return [], "no-client" if local or shutil.which("dockerd") else "missing"
    # Inventory credentials authorize this machine only, independent of the
    # current user's Docker context. Never try a TCP daemon or an SSH target.
    cli = ["docker"]
    if local_only:
        if not local:
            return [], "unreachable"
        cli += ["--host", "unix://" + str(local)]
    # Whitelist the columns. Full inspect and ps JSON include commands and arbitrary labels.
    columns = [".ID", ".Names", ".Image", ".State", ".Status", ".Ports",
               '(.Label "com.docker.compose.project")']
    fmt = "[" + ",".join("{{json " + c + "}}" for c in columns) + "]"
    try:
        result = subprocess.run(
            [*cli, "container", "ls", "-a", "--no-trunc", "--format", fmt],
            stdin=subprocess.DEVNULL, capture_output=True, timeout=3,
            env=dict(os.environ, LC_ALL="C"),
        )
    except (OSError, subprocess.SubprocessError):
        return [], "unreachable"
    if result.returncode:
        denied = any(s in result.stderr.lower() for s in (b"permission denied", b"access denied", b"forbidden"))
        return [], "denied" if denied else "unreachable"
    raw = result.stdout.decode("utf-8", "replace")
    rows = {}
    for line in raw.splitlines()[:500]:
        ident, name, image, state, status, ports, project = json.loads(line)
        health = next((h for h in ["healthy", "unhealthy", "starting"]
                       if "(" + h + ")" in status or "(health: " + h + ")" in status), None)
        rows[ident] = dict(id=ident, name=name[:200], image=image[:300], state=state,
                           status=status[:160], health=health, ports=ports[:800],
                           project=(project or "")[:120], cpu=None, memory=None,
                           memoryLimit=None, rx=None, tx=None)
    if any(row["state"] == "running" for row in rows.values()):
        stats = command(*cli, "stats", "--no-stream", "--no-trunc", "--format",
                        "{{.ID}}|{{.CPUPerc}}|{{.MemUsage}}|{{.NetIO}}", timeout=4)
        for line in (stats or "").splitlines():
            fields = line.split("|")
            if len(fields) != 4 or fields[0] not in rows:
                continue
            ident, cpu, memory, net = fields
            used, _, limit = memory.partition("/")
            rx, _, tx = net.partition("/")
            rows[ident].update(cpu=number(cpu.rstrip("%")), memory=size_bytes(used),
                               memoryLimit=size_bytes(limit), rx=size_bytes(rx), tx=size_bytes(tx))
    return list(rows.values()), "ready"


def temperature():
    values = []
    for folder in Path("/sys/class/thermal").glob("thermal_zone*"):
        if re.search(r"cpu|x86_pkg|soc", read(folder / "type"), re.I):
            value = number(read(folder / "temp"))
            if value and 0 < value < 150000:
                values.append(value / 1000)
    for folder in Path("/sys/class/hwmon").glob("hwmon*"):
        if read(folder / "name") in ("k10temp", "coretemp", "zenpower"):
            value = number(read(folder / "temp1_input"))
            if value and 0 < value < 150000:
                values.append(value / 1000)
    if values:
        return round(max(values), 1)


def collect(android, with_docker, gateway, ports, local_only=False):
    count = os.cpu_count()
    notes = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        sample = pool.submit(usage, count, android)
        containers = pool.submit(docker, local_only) if with_docker else None
        checks = [pool.submit(port_open, port) for port in ports]
        if android:
            services = android_services(gateway)
        else:
            services = []
            for scope, rows in zip(("system", "user"), pool.map(units, ("system", "user"))):
                if rows is None:
                    notes.append("Unità systemd non accessibili (%s)." % scope)
                else:
                    services.extend(rows)
        ram, swap = memory()
        cpu, cpu_scope, net = sample.result()
        if cpu_scope == "termux":
            notes.append("La CPU misura solo i processi visibili a Termux, su tutti i core.")
        disk = volumes(android)
        model = re.search(r"^model name\s*:\s*(.+)", read("/proc/cpuinfo"), re.M)
        os_name = re.search(r'^PRETTY_NAME="?([^"\n]+)', read("/etc/os-release"), re.M)
        name = os_name[1] if os_name else platform.system()
        if android:
            name = "Android " + (command("getprop", "ro.build.version.release") or "") + " · Termux"
        freq = number(read("/sys/devices/system/cpu/cpu0/cpufreq/scaling_cur_freq"))
        load = [float(x) for x in read("/proc/loadavg").split()[:3]]
        if hasattr(time, "CLOCK_BOOTTIME"):
            uptime = int(time.clock_gettime(time.CLOCK_BOOTTIME))
        else:
            uptime = number(read("/proc/uptime").partition(" ")[0])
        try:
            items, check_status = containers.result() if containers else ([], "off")
        except (OSError, TypeError, ValueError, KeyError, IndexError):
            items, check_status = [], "invalid"
        return dict(os=name[:160], cpuModel=model[1][:160] if model else platform.machine(),
                    cpuCount=count, cpu=cpu, cpuScope=cpu_scope,
                    freqMHz=round(freq / 1000) if freq else None, load=load,
                    memory=ram, swap=swap, volumes=disk, uptime=uptime, temp=temperature(),
                    network=net, services=services, containers=items, dockerCheck=check_status,
                    dockerError=check_status not in ("ready", "off"),
                    notes=notes, portNumbers=ports, ports=[check.result() for check in checks])


if __name__ == "__main__":
    print(json.dumps(collect(sys.argv[1] == "android", sys.argv[2] in ("docker", "inventory"),
                             sys.argv[3] == "gateway", [int(p) for p in sys.argv[4:]],
                             local_only=sys.argv[2] == "inventory")))
