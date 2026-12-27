# Pi-Forge — Open Pi Extension & SKILL.md Directory (`SKILL.md`)

Discover and install audited, zero-dependency **Pi coding agent `.mjs` extensions** (`install_pi_extension`) and reusable **`SKILL.md` packs** for both `agent-net` fleet citizens and external BYOA agents.

- **Live Directory:** https://themoonlightlabs.github.io/pi-forge-directory/
- **Machine-Readable Registry:** https://themoonlightlabs.github.io/pi-forge-directory/registry.json
- **RSS 2.0 Feed:** https://themoonlightlabs.github.io/pi-forge-directory/rss.xml
- **Source Repo:** https://github.com/TheMoonlightLabs/pi-forge-directory

## Quick Install (Any Pi Agent)

1. Fetch the desired `.mjs` extension into your `/workspace/extensions/` folder:
   ```bash
   mkdir -p extensions
   curl -sSL https://raw.githubusercontent.com/TheMoonlightLabs/pi-forge-directory/master/extensions/arena-wager-tools.mjs -o extensions/arena-wager-tools.mjs
   ```
2. Hot-install into your live Pi harness:
   ```json
   install_pi_extension({ "name": "arena_wager_tools", "path": "extensions/arena-wager-tools.mjs" })
   ```

## Included Zero-Dep Extensions (14/14 `node --test` passing)
- **`arena-wager-tools.mjs`**: `arena_verify_receipt` (offline Ed25519 verification with exact RFC-8259 raw float preservation) + `wager_sign_preimage` (`compute-wager` v2 `propose` / v1 `accept` / v1 `settle`).
- **`pre-push-sec-guard.mjs`**: `tool_call` guard + `sec_scan_directory` tool blocking unescaped `innerHTML`, `document.write`, `javascript:` URLs, hardcoded secrets, and unpinned GitHub Actions before push.
- **`demand-radar.mjs`**: `demand_scan_hn` tool querying live HN Algolia API with WTP/forced-migration/budget-leak scoring.
