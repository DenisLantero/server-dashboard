import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

function probe(code: string) {
  return JSON.parse(
    execFileSync("python3", ["-IB", "-"], {
      input: `import runpy, json
from pathlib import Path
from tempfile import TemporaryDirectory
p = runpy.run_path('scripts/probe.py')
${code}`,
      encoding: "utf8",
    }),
  );
}

test("Android groups by process name and never treats reused PIDs as CPU samples", () => {
  const [services, cpu] = probe(`
before = {("1", "12", "same"): (23, 100), ("2", "21", "same"): (117, 0), ("3", "7", "new"): (1, 0)}
now = {("1", "12", "same"): (30, 200), ("2", "21", "same"): (120, 300),
       ("3", "99", "new"): (80, 77), ("5", "2", "hidden"): (1, None)}
print(json.dumps(p["android_usage"](before, now, 400)))
`);
  assert.equal(cpu, 2.5);
  assert.deepEqual(services, [
    {
      name: "hidden",
      description: "Processi visibili: 1",
      scope: "termux",
      state: "running",
      cpu: null,
      memory: null,
    },
    {
      name: "new",
      description: "Processi visibili: 1",
      scope: "termux",
      state: "running",
      cpu: null,
      memory: 77,
    },
    {
      name: "same",
      description: "Processi visibili: 2",
      scope: "termux",
      state: "running",
      cpu: 2.5,
      memory: 500,
    },
  ]);
});

test("a systemd restart, reset or unreadable counter never fabricates a percentage", () => {
  const sample = probe(`
with TemporaryDirectory() as temp:
    root = Path(temp)
    groups = {}
    rows = []
    previous = {}
    for i, name in enumerate(("busy","idle","restart","reset","missing")):
        row=p["service"](name+".service","","system","running")
        rows.append(row)
        path=root/row["name"]
        path.mkdir()
        key=("system",row["name"])
        groups[key] = path
        if name == "missing":
            continue
        (path/"cpu.stat").write_text("usage_usec 300000\\nuser_usec 230000")
        (path/"memory.current").write_text("0" if name == "idle" else "8192")
        previous[key] = p["group_cpu"](path)
        if name == "restart":
            previous[key] = (0, 0)
        if name in ("busy","reset"):
            (path/"cpu.stat").write_text("usage_usec " + ("500000" if name=="busy" else "1"))
    p["unit_usage"](rows,groups,previous,1600000)
    print(json.dumps([[r.get("cpu"),r.get("memory")] for r in rows]))
`);
  assert.deepEqual(sample, [
    [12.5, 8192],
    [0, 0],
    [null, 8192],
    [null, 8192],
    [null, null],
  ]);
});
