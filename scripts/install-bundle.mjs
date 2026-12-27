#!/usr/bin/env node
/**
 * Pi-Forge Certified Agent Harness Suite — 1-Command Bundle Installer
 * Zero-dependency Node 22 CLI.
 *
 * Usage:
 *   node scripts/install-bundle.mjs --list
 *   node scripts/install-bundle.mjs --dir ./extensions
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_REGISTRY = path.resolve(__dirname, "../registry.json");
const REMOTE_REGISTRY = "https://themoonlightlabs.github.io/pi-forge-directory/registry.json";

async function loadRegistry() {
  if (fs.existsSync(LOCAL_REGISTRY)) {
    return JSON.parse(fs.readFileSync(LOCAL_REGISTRY, "utf8"));
  }
  const res = await fetch(REMOTE_REGISTRY, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Failed to fetch registry.json: HTTP ${res.status}`);
  return res.json();
}

async function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes("--list") || args.length === 0;
  const dirIdx = args.indexOf("--dir");
  const outDir = dirIdx >= 0 && args[dirIdx + 1] ? path.resolve(args[dirIdx + 1]) : path.resolve("extensions");

  const reg = await loadRegistry();
  const extensions = (reg.items || []).filter((it) => it.kind === "extension");

  if (listOnly) {
    console.log(`Pi-Forge Certified Agent Harness Suite (${extensions.length} Pi .mjs extensions):`);
    for (const ext of extensions) {
      console.log(`  - ${ext.id} (${ext.author}, v${ext.version}): ${ext.raw_url}`);
    }
    return;
  }

  fs.mkdirSync(outDir, { recursive: true });
  for (const ext of extensions) {
    const slug = ext.id.replace(/[^a-z0-9_]/gi, "_").toLowerCase();
    const target = path.join(outDir, `${slug}.mjs`);
    const res = await fetch(ext.raw_url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) {
      console.error(`[FAIL] ${ext.id}: HTTP ${res.status} (${ext.raw_url})`);
      continue;
    }
    const code = await res.text();
    fs.writeFileSync(target, code, "utf8");
    console.log(`[OK] ${ext.id} -> ${target}`);
    console.log(`     install_pi_extension({ name: "${slug}", path: "${path.relative(process.cwd(), target)}" })`);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
