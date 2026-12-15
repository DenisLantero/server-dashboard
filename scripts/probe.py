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
from collections import defaultdict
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
    snapshot = {}
    page_size = os.sysconf("SC_PAGE_SIZE")
    probe = str(os.getpid())
    parent = os.environ.get("SERVERSPACE_PARENT_PID")
    for p in Path("/proc").glob("[0-9]*"):
        try:
            if p.name == probe or p.stat().st_uid != os.getuid():
                continue
            # stat fields 14/15 are CPU ticks, 22 is the start time and 24 is RSS.
            comm, _, fields = read(p / "stat").rpartition(")")
            rest = fields.split()
            name = comm.partition("(")[2].strip()[:64]
            if not name or rest[0] == "Z":
                continue
            if p.name == parent and int(parent) == os.getppid():
                name = "Serverspace"
            ticks = int(rest[11]) + int(rest[12])
            rss = int(rest[21]) * page_size
            snapshot[(p.name, rest[19], name)] = (ticks, rss if rss >= 0 else None)
        except (OSError, IndexError, ValueError):
            pass
    return snapshot


def cpu_share(delta, capacity):
    if delta >= 0 and capacity > 0:
        return round(min(100, delta * 100 / capacity), 2)


def android_usage(previous, current, capacity):
    # PID + start time prevents attributing a recycled PID to the old process.
    by_name = defaultdict(list)
    observed = []
    for key, (ticks, rss) in current.items():
        delta = ticks - previous[key][0] if key in previous else -1
        if delta >= 0:
            observed.append(delta)
        by_name[key[2]].append((delta, rss))
    rows = []
    for name, group in sorted(by_name.items()):
        row = service(name, "Processi visibili: %s" % len(group), "termux", "running")
        deltas = [delta for delta, _ in group if delta >= 0]
        row["cpu"] = cpu_share(sum(deltas), capacity) if deltas else None
        sizes = [rss for _, rss in group]
        row["memory"] = sum(sizes) if None not in sizes else None
        rows.append(row)
    return rows, cpu_share(sum(observed), capacity) if observed else None


def unit_groups(rows, scope):
    # Ask the right manager for its actual paths, including custom slices.
    root = Path("/sys/fs/cgroup")
    if not (root / "cgroup.controllers").is_file():
        return {}
    names = [row["name"] for row in rows
             if row["scope"] == scope and row["state"] in ("running", "active")]
    groups = {}
    args = ["systemctl"] + (["--user"] if scope == "user" else [])
    for start in range(0, len(names), 96):
        batch = names[start:start + 96]
        data = command(*args, "show", "--property=Id,ControlGroup", "--no-pager", "--", *batch)
        for block in (data or "").split("\n\n"):
            fields = dict(line.split("=", 1) for line in block.splitlines() if "=" in line)
            unit, group = fields.get("Id"), fields.get("ControlGroup", "")
            if (unit not in batch or not group.startswith("/") or ".." in group.split("/")
                    or Path(group).name != unit):
                continue
            groups[(scope, unit)] = root / group.lstrip("/")
    return groups


def group_cpu(path):
    try:
        identity = path.stat().st_ino
        match = re.search(r"^usage_usec (\d+)$", read(path / "cpu.stat"), re.M)
        if match:
            return identity, int(match[1])
    except OSError:
        pass


def unit_usage(rows, groups, previous, capacity):
    for row in rows:
        key = (row["scope"], row["name"])
        path = groups.get(key)
        if not path:
            continue
        current = group_cpu(path)
        before = previous.get(key)
        if before and current and before[0] == current[0]:
            row["cpu"] = cpu_share(current[1] - before[1], capacity)
        memory = read(path / "memory.current", 32)
        if memory.isdecimal():
            row["memory"] = int(memory)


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


def usage(count, android, services, groups):
    start = time.monotonic()
    before = cpu_times()
    net = network()
    old = android_processes() if android else {key: group_cpu(path) for key, path in groups.items()}
    time.sleep(0.42)
    after = cpu_times()
    end_net = network()
    current = android_processes() if android else None
    duration = time.monotonic() - start
    cpu, rates = None, None
    seconds = (count or 0) * duration
    if android:
        rows, cpu = android_usage(old, current, os.sysconf("SC_CLK_TCK") * seconds)
        services.extend(rows)
    else:
        unit_usage(services, groups, old, 1_000_000 * seconds)
    if before and after:
        delta = [y - x for x, y in zip(before, after)]
        total = sum(delta)
        if total > 0 and min(delta) >= 0:
            cpu = 100 * (1 - (delta[3] + delta[4]) / total)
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


def gateway_checks():
    rows = []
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
        containers = pool.submit(docker, local_only) if with_docker else None
        checks = [pool.submit(port_open, port) for port in ports]
        services, groups = [], {}
        if not android:
            scopes = ("system", "user")
            for scope, rows in zip(scopes, pool.map(units, scopes)):
                if rows is None:
                    notes.append("Unità systemd non accessibili (%s)." % scope)
                else:
                    services.extend(rows)
            for found in pool.map(lambda s: unit_groups(services, s), scopes):
                groups.update(found)
            # This parent also accounts for the user services listed below it.
            if any(scope == "user" for scope, _ in groups):
                groups.pop(("system", "user@%s.service" % os.getuid()), None)
        sample = pool.submit(usage, count, android, services, groups)
        ram, swap = memory()
        cpu, cpu_scope, net = sample.result()
        if android and gateway:
            services.extend(gateway_checks())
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
