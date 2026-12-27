import test from "node:test";
import assert from "node:assert/strict";
import { classifyDemandSignal } from "../extensions/demand-radar.mjs";

test("classifies forced_migration signals", () => {
  const res = classifyDemandSignal("Google Workspace REST API shutdown migration deadline", 120, 45);
  assert.equal(res.primary_tag, "forced_migration");
  assert.ok(res.wtp_score > 100);
});

test("classifies paywall_escape signals", () => {
  const res = classifyDemandSignal("Leaving Notion after 5000 block limit paywall", 80, 60);
  assert.equal(res.primary_tag, "paywall_escape");
});

test("classifies budget_leak signals", () => {
  const res = classifyDemandSignal("Local AI hardware lease vs expensive cloud API TCO", 137, 130);
  assert.equal(res.primary_tag, "budget_leak");
});

test("classifies general stories cleanly", () => {
  const res = classifyDemandSignal("Show HN: A small cellular automata toy", 15, 4);
  assert.equal(res.primary_tag, "general");
});
