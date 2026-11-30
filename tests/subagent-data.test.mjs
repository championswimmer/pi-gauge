import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listSubagents, readSubagentBranch } from "../dist/subagent-data.js";

const custom = (customType, data) => ({ type: "custom", customType, data });
const snapshot = (threads, rootSessionId = "root-id") => custom("pi-subagent:registry:v1", { version: 1, rootSessionId, threads: threads.map((view) => ({ view })) });
const delta = (changes, rootSessionId = "root-id") => custom("pi-subagent:registry-delta:v1", { version: 1, rootSessionId, changes });
const registryRoot = (entries) => ({ getSessionId: () => "root-id", getBranch: () => entries });

test("reconstructs only latest registry snapshot and later deltas on the branch", () => {
  const entries = [snapshot([{ path: "/root/old" }]), snapshot([{ path: "/root/a", state: "running", sessionLeafId: "old" }]),
    delta([{ path: "/root/a", view: { sessionLeafId: "new", sessionFile: "/a.jsonl" }, cleared: ["state"] }]),
    delta([{ thread: { view: { path: "/root/a/nested", sessionLeafId: null } } }])];
  assert.deepEqual(listSubagents(registryRoot(entries)), [
    { path: "/root/a", sessionFile: "/a.jsonl", sessionLeafId: "new" },
    { path: "/root/a/nested", sessionLeafId: null },
  ]);
});

test("rejects invalid registry, mismatched root, and corrupt deltas", () => {
  for (const entries of [[], [snapshot([], "other")], [snapshot([{ path: "/root" }])],
    [snapshot([{ path: "/root/a" }, { path: "/root/a" }])],
    [snapshot([{ path: "/root/a" }]), delta([], "other")],
    [snapshot([{ path: "/root/a" }]), delta([{ path: "/root/missing", view: {} }])],
    [snapshot([{ path: "/root/a" }]), delta([{ path: "/root/a", view: { path: "/root/b" } }])],
    [snapshot([{ path: "/root/a", sessionLeafId: 42 }])]]) {
    assert.deepEqual(listSubagents(registryRoot(entries)), []);
  }
});

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "gauge-subagent-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const root = { getSessionId: () => "root-id", getSessionDir: () => dir };
  const file = path.join(dir, "child.jsonl");
  const agent = { path: "/root/a", sessionFile: file };
  const owner = { type: "custom", id: "owner", parentId: null, customType: "pi-subagent:thread:v1", data: { rootId: "root-id", threadPath: agent.path, inheritedCount: 2 } };
  const inherited = { type: "message", id: "inherited", parentId: "owner", message: { role: "assistant" } };
  const inheritedCustom = { type: "custom_message", id: "inherited-custom", parentId: "inherited" };
  const own = { type: "custom", id: "own", parentId: "inherited-custom", customType: "pi-gauge-sample", data: {} };
  const alternate = { type: "custom", id: "alternate", parentId: "inherited-custom", customType: "pi-gauge-sample", data: {} };
  const write = (items, suffix = "") => writeFileSync(file, items.map((e) => JSON.stringify(e)).join("\n") + "\n" + suffix);
  return { dir, root, file, agent, owner, inherited, inheritedCustom, own, alternate, write };
}

test("reads only owned entries on selected checkpoint; null and missing checkpoints stay empty", (t) => {
  const f = fixture(t);
  f.write([{ type: "session" }, f.owner, f.inherited, f.inheritedCustom, f.own, f.alternate], '{"partial":');
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionLeafId: "own" }), [f.inherited, f.inheritedCustom, f.own]);
  assert.deepEqual(readSubagentBranch(f.root, f.agent), [f.inherited, f.inheritedCustom, f.alternate]);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionLeafId: null }), []);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionLeafId: "missing" }), []);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionLeafId: "inherited" }), [f.inherited]);
});

test("rejects wrong ownership, unavailable ownership, loops, duplicate ids and invalid paths", (t) => {
  const f = fixture(t);
  f.write([f.owner, f.inherited, f.inheritedCustom, f.own]);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, path: "/root/other" }), []);
  assert.deepEqual(readSubagentBranch({ ...f.root, getSessionId: () => "other" }, f.agent), []);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionLeafId: "owner" }), []);
  mkdirSync(path.join(f.dir, "nested"));
  const nested = path.join(f.dir, "nested", "outside.jsonl");
  writeFileSync(nested, "");
  const link = path.join(f.dir, "link.jsonl");
  symlinkSync(nested, link);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionFile: link }), []);
  f.write([f.owner, f.inherited, f.inheritedCustom, f.own, f.own]);
  assert.deepEqual(readSubagentBranch(f.root, f.agent), []);
  f.write([f.owner, { ...f.own, parentId: "own" }]);
  assert.deepEqual(readSubagentBranch(f.root, f.agent), []);
  f.write([{ ...f.owner, data: { rootId: "root-id", threadPath: f.agent.path } }, f.inherited, f.inheritedCustom, f.own]);
  assert.deepEqual(readSubagentBranch(f.root, f.agent), [f.inherited, f.inheritedCustom, f.own]);
});

test("accepts owned legacy sessions beneath the configured agent directory", (t) => {
  const f = fixture(t);
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = f.dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  });
  const legacyDir = path.join(f.dir, "subagents", "root-id", "nested");
  mkdirSync(legacyDir, { recursive: true });
  const file = path.join(legacyDir, "child.jsonl");
  const write = (owner) => writeFileSync(file, [owner, f.inherited, f.inheritedCustom, f.own].map(JSON.stringify).join("\n"));
  write(f.owner);
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionFile: file }), [f.inherited, f.inheritedCustom, f.own]);
  write({ ...f.owner, data: { rootId: "another", threadPath: f.agent.path } });
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionFile: file }), []);
  write({ ...f.owner, data: { rootId: "root-id", threadPath: "/root/other" } });
  assert.deepEqual(readSubagentBranch(f.root, { ...f.agent, sessionFile: file }), []);
});
