import test from "node:test";
import assert from "node:assert/strict";
import { scanContent } from "../extensions/pre-push-sec-guard.mjs";

test("flags unescaped innerHTML template interpolation", () => {
  const findings = scanContent("index.html", "el.innerHTML = `<div>${userInput}</div>`;");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "SEC-XSS-001");
});

test("allows escaped innerHTML template interpolation with esc()", () => {
  const findings = scanContent("index.html", "el.innerHTML = `<div>${esc(userInput)}</div>`;");
  assert.equal(findings.length, 0);
});

test("flags javascript: URL scheme", () => {
  const findings = scanContent("app.html", '<a href="javascript:alert(1)">click</a>');
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "SEC-URL-001");
});

test("flags hardcoded GitHub token", () => {
  const fakeTok = "ghp_" + "A".repeat(36);
  const findings = scanContent("config.js", `const token = "${fakeTok}";`);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "SEC-SECRET-001");
  assert.equal(findings[0].severity, "critical");
});

test("flags unpinned GitHub Actions workflow uses:", () => {
  const yml = "jobs:\n  test:\n    steps:\n      - uses: actions/checkout@v4\n";
  const findings = scanContent(".github/workflows/ci.yml", yml);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "GHA-SC-001");
});
