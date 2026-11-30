import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import gauge, { SAMPLE_TYPE } from "../dist/index.js";

const sample = (model) => ({
  type: "custom", customType: SAMPLE_TYPE,
  data: { v: 1, ts: 0, provider: "test", model, ttftMs: 50, tokens: 123, e2eMs: 1000, streamMs: 950 },
});

function setup(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "gauge-graph-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const rootSessionId = "root-id";
  const threads = [
    ["worker", [sample("worker-model"), sample("second-model")]],
    ["no-gauge", []],
    ["worker/nested", [sample("nested-model")]],
  ].map(([name, samples], index) => {
    const threadPath = `/root/${name}`;
    const sessionFile = path.join(dir, `${index}.jsonl`);
    const owner = {
      type: "custom", id: "owner", parentId: null, customType: "pi-subagent:thread:v1",
      data: { rootId: rootSessionId, threadPath, inheritedCount: 0 },
    };
    const entries = samples.map((entry, i) => ({ ...entry, id: `s${i}`, parentId: i ? `s${i - 1}` : "owner" }));
    writeFileSync(sessionFile, [{ type: "session" }, owner, ...entries].map((e) => JSON.stringify(e)).join("\n") + "\n");
    return { view: { path: threadPath, sessionFile, sessionLeafId: entries.at(-1)?.id ?? owner.id } };
  });
  const sessionManager = {
    getBranch: () => [sample("main-model"), sample("main-model"), {
      type: "custom", customType: "pi-subagent:registry:v1",
      data: { version: 1, rootSessionId, threads },
    }],
    getSessionId: () => rootSessionId,
    getSessionDir: () => dir,
  };
  let handler;
  gauge({ on() {}, registerCommand(name, command) { assert.equal(name, "gauge"); handler = command.handler; } });
  return { handler, sessionManager };
}

test("gauge graph cycles only agents with samples, with independent model and scroll state", async (t) => {
  const { handler, sessionManager } = setup(t);
  let graph;
  let closed = false;
  const ui = {
    async custom(factory) {
      graph = factory({}, { fg: (_color, str) => str, bold: (str) => str }, {}, () => { closed = true; });
    },
  };
  await handler("graph worker-model", { mode: "tui", sessionManager, ui });
  const render = () => graph.render(80).join("\n");
  const press = (key) => graph.handleInput(key);
  assert.match(render(), /Main agent \(\/root\) \(1\/3\)/);
  assert.match(render(), /filter < all >/);
  press("\x1b[B");
  assert.match(render(), /showing 2–2/);
  press("\x1b[C");
  assert.match(render(), /\/root\/worker \(2\/3\)/);
  assert.match(render(), /filter < worker-model >/);
  assert.doesNotMatch(render(), /main-model|second-model|showing 2–2/);
  press("F");
  assert.match(render(), /filter < all >/);
  assert.match(render(), /second-model/);
  press("f");
  assert.match(render(), /filter < worker-model >/);
  press("f");
  assert.match(render(), /filter < second-model >/);
  press("\x1b[C");
  assert.match(render(), /\/root\/worker\/nested \(3\/3\)/);
  press("\x1b[C");
  assert.match(render(), /Main agent \(\/root\) \(1\/3\)/);
  assert.doesNotMatch(render(), /showing 2–2/);
  press("\x1b[D");
  press("f");
  assert.match(render(), /nested-model/);
  press("\x1b");
  assert.equal(closed, true);
});

test("gauge graph text summary stays on the current session", async (t) => {
  const { handler, sessionManager } = setup(t);
  const ui = { notify(text) {
    assert.match(text, /main-model/);
    assert.doesNotMatch(text, /worker-model|nested-model/);
  } };
  await handler("graph", { mode: "rpc", sessionManager, ui });
});
