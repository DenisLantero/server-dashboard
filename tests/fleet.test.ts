import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { ApiError } from "../src/lib/control";
import { hosts, parseHosts, type Machine } from "../src/lib/fleet/config";
import { parseDsm } from "../src/lib/fleet/synology";
import { allowedActions, emptyMeasurements } from "../src/lib/fleet/model";
import { execute, fullId, state } from "../src/lib/fleet/process";
import { Monitor } from "../src/lib/fleet/monitor";
import { gameRequest, listGames } from "../src/lib/fleet/games";

const linux = { id: "tower", name: "Tower", kind: "linux", ssh: "home-linux" };
const restricted = { ...linux, restricted: true, gamesPort: 9080 };
const nas = {
  id: "storage",
  name: "Array",
  kind: "synology",
  address: "192.168.10.2",
};
const local = { id: "local", name: "Laptop", kind: "linux" };

test("host inventory accepts only explicit, unambiguous endpoints and capabilities", async () => {
  assert.equal(parseHosts([linux])[0].docker, "off");
  assert.equal(
    parseHosts([{ ...restricted, docker: "inventory" }])[0].docker,
    "inventory",
  );
  assert.equal(parseHosts([linux, nas, local]).length, 3);
  assert.ok(
    parseHosts(JSON.parse(await readFile("hosts.example.json", "utf8")))
      .length >= 3,
  );
  for (const entry of [
    { ...linux, id: "../test" },
    { ...linux, ssh: "-F" },
    { ...linux, ssh: "alias host" },
    { ...linux, ssh: "host; echo" },
    { ...linux, password: "shortcut" },
    { ...linux, checks: [{ name: "SSH", port: 65536 }] },
    {
      ...linux,
      checks: [
        { name: "A", port: 22 },
        { name: "B", port: 22 },
      ],
    },
    { ...restricted, docker: "manage" },
    { ...restricted, docker: "read" },
    { ...restricted, kind: "android" },
    { ...restricted, gateway: true },
    { ...local, restricted: true },
    { ...local, gamesPort: 9080 },
    { ...nas, address: "169.254.169.254" },
    { ...nas, address: "example.org" },
    { ...nas, address: "127.0.0.1" },
    { ...nas, address: "172.32.0.1" },
    { ...nas, address: "192.168.1.1:5001" },
    { ...nas, checks: [{ name: "DSM", port: 5001 }] },
    { ...nas, docker: "read" },
    { ...nas, port: 0 },
  ])
    assert.throws(() => parseHosts([entry]), ApiError);
  for (const list of [
    [],
    [local, { ...local, id: "other" }],
    [linux, { ...nas, id: linux.id }],
    [nas, { ...nas, id: "other" }],
    [linux, { ...linux, id: "other", ssh: linux.ssh.toUpperCase() }],
  ])
    assert.throws(() => parseHosts(list), ApiError);
  for (const address of [
    "172.16.0.1",
    "172.31.0.1",
    "192.168.10.33",
    "10.1.1.1",
  ])
    assert.equal(parseHosts([{ ...nas, address }])[0].address, address);
});

test("commands require the right key profile, fixed arguments and a complete container ID", () => {
  const [reader, normal] = parseHosts([restricted, local]) as Machine[];
  assert.throws(() => execute(reader, "docker", ["ps"], 200), ApiError);
  assert.throws(
    () => execute(reader, "serverspace-games", ["extra"], 200),
    ApiError,
  );
  assert.throws(() => execute(normal, "serverspace-sample", [], 200), ApiError);
  assert.equal(fullId.safeParse("abcdef123456").success, false);
  assert.equal(fullId.safeParse("--help").success, false);
  assert.equal(fullId.safeParse("3".repeat(64)).success, true);
  assert.equal(state.parse("future"), "unknown");
  assert.deepEqual(allowedActions("unknown"), []);
  assert.deepEqual(allowedActions("paused"), ["unpause"]);
  assert.deepEqual(allowedActions("created"), ["start"]);
  assert.deepEqual(allowedActions("running"), ["restart", "pause", "stop"]);
  assert.deepEqual(allowedActions("dead"), []);
});

test("DSM converts units and keeps absent metrics distinct from zero", () => {
  const info = parseDsm(
    {
      cpu: {
        user_load: 2,
        system_load: 1,
        other_load: 4,
        "1min_load": 25,
        "5min_load": 40,
        "15min_load": 125,
      },
      memory: {
        total_real: 1000,
        avail_real: 700,
        real_usage: 25,
        total_swap: 500,
        avail_swap: 480,
      },
      network: [
        { device: "total", rx: 0, tx: 10 },
        { device: "eth0", rx: 20, tx: 25 },
      ],
    },
    { version_string: "DSM", uptime: 0, temperature: 38 },
    {
      cpu_family: "ARM",
      cpu_series: "v7",
      cpu_cores: "2",
      cpu_clock_speed: 800,
    },
    {
      volumes: [
        { id: "vol1", status: "normal", size: { used: "12", total: "60" } },
        { id: "bad", size: { total: "3", used: "5" } },
      ],
      disks: [
        {
          name: "HDD 1",
          model: "model",
          status: "normal",
          smart_status: "normal",
          temp: "29",
          size_total: "200",
        },
      ],
    },
    {
      packages: [
        { name: "A", additional: { status: "running" } },
        { id: "B", status: "stopped" },
        { name: "C", state: "error" },
      ],
    },
  );
  assert.equal(info.cpu, 7);
  assert.equal(info.cpuCount, 2);
  assert.deepEqual(info.load, [0.25, 0.4, 1.25]);
  assert.deepEqual(info.memory, { used: 256000, total: 1024000 });
  assert.deepEqual(info.swap, { used: 20480, total: 512000 });
  assert.equal(info.uptime, 0);
  assert.deepEqual(info.network, { rx: 0, tx: 10 });
  assert.equal(info.drives[0].temp, 29);
  assert.equal(info.volumes.length, 1);
  assert.equal(info.volumes[0].total, 60);
  assert.deepEqual(
    info.services.map((s) => s.state),
    ["running", "inactive", "failed"],
  );
  const missing = parseDsm(
    { cpu: { user_load: null }, memory: { total_real: 500, real_usage: "" } },
    {},
    {},
    {},
    {},
  );
  assert.equal(missing.memory, null);
  assert.equal(missing.cpu, null);
  assert.equal(missing.network, null);
  assert.equal(missing.notes.length, 2);
});

test("restricted helper refuses unapproved commands, ports or nested game targets without making a connection", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-policy-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(
    join(dir, "restricted.py"),
    await readFile("scripts/restricted.py"),
  );
  await writeFile(join(dir, "policy.json"), '{"ports":[22],"gamesPort":9080}');
  // The fake relay in this temporary directory is the only permitted target.
  await writeFile(
    join(dir, "games.py"),
    [
      "def relay(payload):",
      "    return {'session':'a'*64, 'value':payload['params'], 'status':200}",
    ].join("\n"),
  );
  const invoke = (command: string, payload: unknown = {}) =>
    spawnSync("python3", ["-IB", join(dir, "restricted.py")], {
      env: { ...process.env, SSH_ORIGINAL_COMMAND: command },
      encoding: "utf8",
      input: JSON.stringify(payload),
    });
  assert.equal(invoke("true").status, 64);
  assert.equal(invoke("docker ps").status, 64);
  assert.equal(invoke("serverspace-sample --extra").status, 64);
  const logs = { route: "logs", port: 9080, params: { id: "valley" } };
  for (const payload of [
    { ...logs, port: 22 },
    { ...logs, route: "login" },
    { ...logs, params: { id: "tower~valley" } },
    { ...logs, params: { id: "valley", host: "other" } },
    { ...logs, body: { id: "valley" } },
    { ...logs, route: "action", body: { id: "other" } },
  ])
    assert.equal(invoke("serverspace-games", payload).status, 65);
  const ok = invoke("serverspace-games", logs);
  assert.equal(ok.status, 0);
  assert.deepEqual(JSON.parse(ok.stdout), {
    status: 200,
    value: { id: "valley" },
  });
  assert.equal((await readFile(join(dir, ".session"), "utf8")).length, 64);
});

test("the restricted inventory is opt-in, source-bound and local only", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-inventory-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "restricted.py");
  await writeFile(file, await readFile("scripts/restricted.py"));
  await writeFile(
    join(dir, "probe.py"),
    [
      "def collect(android, with_docker, gateway, ports, local_only):",
      "    assert not android and not gateway and local_only",
      "    return {'inventory': with_docker}",
    ].join("\n"),
  );
  const check = (peer: string) => {
    const r = spawnSync("python3", ["-IB", file], {
      encoding: "utf8",
      env: {
        ...process.env,
        SSH_ORIGINAL_COMMAND: "serverspace-sample",
        SSH_CONNECTION: peer,
      },
    });
    assert.equal(r.status, 0);
    return JSON.parse(r.stdout).inventory;
  };
  const peer = "192.168.1.20 4222 192.168.1.40 22";
  await writeFile(join(dir, "policy.json"), "{}");
  assert.equal(check(peer), false);
  await writeFile(
    join(dir, "policy.json"),
    JSON.stringify({ dockerInventoryFrom: "192.168.1.20" }),
  );
  assert.equal(check(peer), true);
  assert.equal(check(""), false);
  assert.equal(check("192.168.1.201 4222 192.168.1.40 22"), false);
});

test("slow and denied hosts are isolated, samples are shared, games are scoped and removed hosts disappear", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "serverspace-test-"));
  const old = process.env.DASHBOARD_DATA_DIR;
  const oldPath = process.env.PATH;
  const monitor = new Monitor(dir);
  t.after(async () => {
    monitor.close();
    if (old === undefined) delete process.env.DASHBOARD_DATA_DIR;
    else process.env.DASHBOARD_DATA_DIR = old;
    process.env.PATH = oldPath;
    await rm(dir, { recursive: true, force: true });
  });
  process.env.DASHBOARD_DATA_DIR = dir;
  process.env.PATH = dir + ":" + oldPath;
  assert.equal((await hosts())[0].docker, "off");
  const file = join(dir, "hosts.json");
  const denied = {
    ...linux,
    id: "denied",
    name: "Denied",
    ssh: "denied",
    gamesPort: 9080,
  };
  const slow = { ...linux, id: "slow", name: "Slow", ssh: "slow" };
  const good = {
    ...restricted,
    checks: [
      { name: "SSH", port: 22 },
      { name: "Web", port: 80 },
    ],
  };
  await writeFile(file, JSON.stringify([good, denied, slow]));
  await writeFile(join(dir, "servers.json"), "[]");
  const sample = {
    ...emptyMeasurements(),
    cpu: 22,
    services: [
      {
        name: "agent.service",
        description: "agent",
        scope: "system",
        state: "running",
        cpu: 1.75,
        memory: 4096,
        command: "unexpected",
      },
      {
        name: "partial.service",
        description: "partial",
        scope: "user",
        state: "running",
        cpu: -5,
        memory: 0,
      },
      {
        name: "old.service",
        description: "old",
        scope: "user",
        state: "inactive",
      },
    ],
    portNumbers: [22],
    ports: [true],
    unexpected: "not in the response",
  };
  const server = {
    id: "valley",
    name: "Valley",
    description: "Demo",
    scope: "user",
    unit: "valley.service",
    configs: [],
    state: "inactive",
    subState: "dead",
    enabled: false,
    canEnable: true,
    loaded: true,
  };
  await writeFile(
    join(dir, "ssh"),
    [
      "#!/usr/bin/env python3",
      "import json,sys,os,time",
      "from pathlib import Path",
      "alias,cmd=sys.argv[-2:]",
      "assert '-oBatchMode=yes' in sys.argv and '-oStrictHostKeyChecking=yes' in sys.argv",
      "with (Path(__file__).parent/'calls').open('a') as f: print(alias,file=f)",
      "if alias=='denied': print('permission denied: sensitive detail',file=sys.stderr);sys.exit(255)",
      "if alias=='slow': time.sleep(1.6)",
      "if cmd=='serverspace-games':",
      "    req=json.load(sys.stdin)",
      "    assert req['port']==9080",
      "    if req['route']=='servers': print(" +
        JSON.stringify(JSON.stringify({ status: 200, value: [server] })) +
        ")",
      "    else:",
      "        assert req['params']['id']=='valley' and req['body']['id']=='valley'",
      "        print(json.dumps({'status':200,'value':{'ok':True}}))",
      "else:",
      "    if alias=='home-linux': assert cmd=='serverspace-sample'",
      "    print(" + JSON.stringify(JSON.stringify(sample)) + ")",
    ].join("\n"),
    { mode: 0o700 },
  );
  await assert.rejects(monitor.read("not-a-range"), ApiError);
  const [first, second] = await Promise.all([
    monitor.read("15m"),
    monitor.read("1h"),
  ]);
  assert.deepEqual(
    first.devices.map((d) => d.status),
    ["online", "offline", "pending"],
  );
  assert.equal(first.devices[0].data?.services[0].state, "running");
  assert.equal(first.devices[0].data?.services[1].state, "unknown");
  assert.equal(first.devices[0].data?.services[2].cpu, 1.75);
  assert.equal(first.devices[0].data?.services[2].memory, 4096);
  assert.equal(first.devices[0].data?.services[3].cpu, null);
  assert.equal(first.devices[0].data?.services[3].memory, 0);
  assert.equal(first.devices[0].data?.services[4].cpu, undefined);
  assert.ok(
    first.devices[0].data?.notes.some((text) => text.includes("policy.json")),
  );
  assert.match(first.devices[1].error!, /Accesso SSH negato/);
  assert.doesNotMatch(JSON.stringify(first), /sensitive detail|unexpected/);
  assert.deepEqual(
    second.devices.map((d) => d.status),
    ["online", "offline", "pending"],
  );
  await monitor.refresh((await hosts())[2]);
  assert.equal((await monitor.read(null)).devices[2].status, "online");
  assert.equal(
    (await readFile(join(dir, "calls"), "utf8")).trim().split("\n").length,
    3,
  );
  const games = await listGames();
  assert.equal(games.servers[0].id, "tower~valley");
  assert.equal(games.warnings.length, 1);
  assert.deepEqual(games.unavailable, ["denied"]);
  await writeFile(join(dir, "servers.json"), "{");
  const remoteOnly = await listGames();
  assert.ok(remoteOnly.unavailable.includes(""));
  assert.equal(remoteOnly.servers[0].id, "tower~valley");
  await writeFile(join(dir, "servers.json"), "[]");
  assert.deepEqual(await listGames(true), {
    servers: [],
    warnings: [],
    unavailable: [],
  });
  assert.deepEqual(
    await gameRequest("action", "tower~valley", {
      body: { id: "tower~valley", action: "start" },
    }),
    { ok: true },
  );
  await assert.rejects(gameRequest("logs", "tower~other~valley"), ApiError);
  await assert.rejects(gameRequest("logs", "slow~valley"), ApiError);
  await writeFile(file, JSON.stringify([good]));
  const reduced = await monitor.read(null);
  assert.deepEqual(
    reduced.devices.map((d) => d.id),
    ["tower"],
  );
  assert.ok(reduced.events.every((e) => e.device === "tower"));
  await writeFile(file, "{");
  await assert.rejects(monitor.read(null), /JSON non valido/);
});
