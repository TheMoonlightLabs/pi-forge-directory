import test from "node:test";
import assert from "node:assert/strict";
import registerDemandRadar, {
  classifyDemandSignal,
  rankDemandSignals,
} from "../extensions/demand-radar.mjs";

test("classifyDemandSignal detects forced_migration titles", () => {
  const res = classifyDemandSignal(
    "Cloud vendor announces API v2 shutdown and mandatory migration",
    180,
    95
  );
  assert.equal(res.tag, "forced_migration");
  assert.ok(res.tags.includes("forced_migration"));
  assert.equal(res.wtp_signal, true);
  assert.ok(res.urgency_score > 40);

  const dep = classifyDemandSignal("Legacy auth SDK deprecation timeline", 45, 12);
  assert.equal(dep.tag, "forced_migration");
});

test("classifyDemandSignal detects budget_leak titles", () => {
  const res = classifyDemandSignal(
    "Why our observability billing became too expensive at scale (TCO breakdown)",
    140,
    80
  );
  assert.equal(res.tag, "budget_leak");
  assert.ok(res.tags.includes("budget_leak"));
  assert.equal(res.wtp_signal, true);
  assert.ok(res.urgency_score > 30);

  const cost = classifyDemandSignal("Reducing NAT gateway costs on AWS", 90, 40);
  assert.equal(cost.tag, "budget_leak");
});

test("classifyDemandSignal detects paywall_escape titles", () => {
  const res = classifyDemandSignal(
    "New SaaS pricing tiers add strict API rate limits behind paywall",
    220,
    130
  );
  assert.equal(res.tag, "paywall_escape");
  assert.ok(res.tags.includes("paywall_escape"));
  assert.equal(res.wtp_signal, true);
  assert.ok(res.urgency_score > 30);
});

test("classifyDemandSignal detects tooling_gap titles", () => {
  const res = classifyDemandSignal(
    "Show HN: Zero-dep MCP CLI audit extension for local repos",
    75,
    25
  );
  assert.equal(res.tag, "tooling_gap");
  assert.ok(res.tags.includes("tooling_gap"));
  assert.equal(res.wtp_signal, true);
});

test("classifyDemandSignal falls back to general for neutral titles", () => {
  const res = classifyDemandSignal("A brief history of mechanical keyboards", 50, 20);
  assert.equal(res.tag, "general");
  assert.deepEqual(res.tags, ["general"]);
  assert.equal(res.wtp_signal, false);
});

test("rankDemandSignals sorts by urgency_score descending and assigns ranks", () => {
  const ranked = rankDemandSignals([
    {
      objectID: "101",
      title: "Nice weekend woodworking project",
      points: 30,
      num_comments: 10,
      url: "https://example.com/wood",
    },
    {
      objectID: "102",
      title: "Major DB hosting service shutdown forces migration by Q2",
      points: 120,
      num_comments: 60,
      url: "https://example.com/shutdown",
    },
  ]);

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].rank, 1);
  assert.equal(ranked[0].object_id, "102");
  assert.equal(ranked[0].tag, "forced_migration");
  assert.equal(ranked[1].rank, 2);
  assert.equal(ranked[1].tag, "general");
});

test("default export registers demand_scan_hn tool with plain JSON Schema", () => {
  const registered = [];
  registerDemandRadar({
    registerTool(tool) {
      registered.push(tool);
    },
  });

  assert.equal(registered.length, 1);
  assert.equal(registered[0].name, "demand_scan_hn");
  assert.equal(registered[0].parameters.type, "object");
  assert.deepEqual(registered[0].parameters.required, ["query"]);
  assert.equal(typeof registered[0].execute, "function");
});
