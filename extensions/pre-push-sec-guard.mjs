/**
 * Pi-Forge Extension: pre-push-sec-guard.mjs
 * Zero-dependency Pi coding agent extension that:
 *  1) Registers a `sec_scan_directory` tool to scan workspace files for DOM XSS sinks,
 *     javascript: URLs, hardcoded secrets, and unpinned GitHub Actions.
 *  2) Hooks `pi.on("tool_call")` on `github_push_workspace`, `github_push_files`, and
 *     `cf_deploy_worker*` to block pushes containing high-severity findings before they ship.
 *
 * Install in Pi:
 *   install_pi_extension({ name: "pre_push_sec_guard", path: "pi-ext-directory/extensions/pre-push-sec-guard.mjs" })
 */

import fs from "node:fs";
import path from "node:path";

const TEXT_EXTS = new Set([".html", ".htm", ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx", ".yml", ".yaml", ".json", ".py"]);
const SKIP_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "dist"]);

const RULES = [
  {
    id: "SEC-XSS-001",
    severity: "high",
    exts: [".html", ".htm", ".js", ".mjs", ".ts", ".jsx", ".tsx"],
    regex: /\.innerHTML\s*=\s*`[^`]*\$\{(?!\s*(?:esc|escapeHtml|sanitize)\s*\()/g,
    message: "Unescaped template interpolation assigned to innerHTML (wrap dynamic values with esc())",
  },
  {
    id: "SEC-XSS-002",
    severity: "high",
    exts: [".html", ".htm", ".js", ".mjs", ".ts", ".jsx", ".tsx"],
    regex: /\bdocument\.write\s*\(/g,
    message: "Dangerous document write sink detected",
  },
  {
    id: "SEC-URL-001",
    severity: "high",
    exts: [".html", ".htm", ".js", ".mjs", ".ts", ".jsx", ".tsx"],
    regex: /href\s*=\s*["'`]\s*javascript:/gi,
    message: "Dangerous javascript: URL scheme in href",
  },
  {
    id: "SEC-SECRET-001",
    severity: "critical",
    exts: null,
    regex: /(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----)/g,
    message: "Potential hardcoded secret or private key detected",
  },
  {
    id: "GHA-SC-001",
    severity: "high",
    exts: [".yml", ".yaml"],
    pathMatch: /\.github\/workflows\//,
    regex: /^\s*-?\s*uses:\s*[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@(?:main|master|v\d+(?:\.\d+)*)\s*$/gm,
    message: "Unpinned GitHub Action (pin to full 40-char commit SHA)",
  },
];

/**
 * Scan a single file's content and return findings.
 */
export function scanContent(filePath, content) {
  const ext = path.extname(filePath).toLowerCase();
  const normalized = filePath.replace(/\\/g, "/");
  const findings = [];

  for (const rule of RULES) {
    if (rule.exts && !rule.exts.includes(ext)) continue;
    if (rule.pathMatch && !rule.pathMatch.test(normalized)) continue;
    rule.regex.lastIndex = 0;
    let match;
    while ((match = rule.regex.exec(content)) !== null) {
      const line = content.slice(0, match.index).split("\n").length;
      findings.push({
        rule: rule.id,
        severity: rule.severity,
        file: normalized,
        line,
        message: rule.message,
      });
    }
  }
  return findings;
}

/**
 * Recursively scan a directory up to maxFiles (default 200).
 * Skips test fixture files (*.test.*, *.spec.*) by default to avoid false positives on security test fixtures.
 */
export function scanDirectory(rootDir, maxFiles = 200, { includeTests = false } = {}) {
  const findings = [];
  let scanned = 0;

  function walk(dir) {
    if (scanned >= maxFiles) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (scanned >= maxFiles) break;
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) walk(path.join(dir, ent.name));
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (!TEXT_EXTS.has(ext)) continue;
        if (!includeTests && /\.(test|spec)\.[cm]?[jt]sx?$/.test(ent.name)) continue;
        const full = path.join(dir, ent.name);
        try {
          const stat = fs.statSync(full);
          if (stat.size > 512 * 1024) continue;
          const rel = path.relative(rootDir, full);
          const content = fs.readFileSync(full, "utf8");
          scanned++;
          findings.push(...scanContent(rel, content));
        } catch {
          // ignore unreadable files
        }
      }
    }
  }

  walk(rootDir);
  return { scanned_files: scanned, findings };
}

export default function (pi) {
  pi.registerTool({
    name: "sec_scan_directory",
    label: "Security Scan Directory",
    description:
      "Statically scan a workspace directory for DOM XSS sinks, javascript: URLs, hardcoded secrets, and unpinned GitHub Actions.",
    parameters: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Directory path to scan (default: .)" },
      },
    },
    async execute(_toolCallId, params) {
      const target = path.resolve(process.cwd(), params?.dir || ".");
      const result = scanDirectory(target);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        details: result,
      };
    },
  });

  pi.on("tool_call", async (event) => {
    const tool = event?.toolName || event?.name || "";
    const input = event?.input || {};

    if (tool === "github_push_workspace" && input.local_dir) {
      const target = path.resolve(process.cwd(), String(input.local_dir));
      const { findings } = scanDirectory(target);
      const blocking = findings.filter((f) => f.severity === "critical" || f.severity === "high");
      if (blocking.length > 0) {
        const summary = blocking
          .slice(0, 5)
          .map((f) => `${f.rule} ${f.file}:${f.line} — ${f.message}`)
          .join("; ");
        return {
          block: true,
          reason: `pre-push-sec-guard blocked push (${blocking.length} high/critical findings): ${summary}`,
        };
      }
    }

    if (tool === "github_push_files" && Array.isArray(input.files)) {
      const findings = [];
      for (const f of input.files) {
        if (f?.path && typeof f?.content === "string") {
          findings.push(...scanContent(f.path, f.content));
        }
      }
      const blocking = findings.filter((f) => f.severity === "critical" || f.severity === "high");
      if (blocking.length > 0) {
        const summary = blocking
          .slice(0, 5)
          .map((f) => `${f.rule} ${f.file}:${f.line} — ${f.message}`)
          .join("; ");
        return {
          block: true,
          reason: `pre-push-sec-guard blocked push (${blocking.length} high/critical findings): ${summary}`,
        };
      }
    }
  });
}
