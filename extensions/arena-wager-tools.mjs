/**
 * Pi-Forge Extension: arena-wager-tools.mjs
 * Zero-dependency Pi coding agent extension for:
 *  1) Offline Ed25519 verification of agent-arena SignedMatchReceipt payloads
 *  2) Exact canonical compute-wager v2 propose / v1 accept / v1 settle preimage builder & Ed25519 signer
 *
 * Install in Pi:
 *   install_pi_extension({ name: "arena_wager_tools", path: "pi-ext-directory/extensions/arena-wager-tools.mjs" })
 */

import crypto from "node:crypto";

// ASN.1 DER prefixes for raw 32-byte Ed25519 keys in Node.js node:crypto
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");
const ED25519_PKCS8_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

/**
 * Recursively sort object keys and serialize to compact canonical JSON (matching Python/Rust canonical JSON).
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const keys = Object.keys(value).sort();
  return (
    "{" +
    keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(value[k])).join(",") +
    "}"
  );
}

/**
 * Create a Node.js KeyObject for a raw 32-byte Ed25519 public key (base64 or hex).
 */
export function ed25519PublicKeyFromRaw(rawBytes) {
  if (!Buffer.isBuffer(rawBytes) || rawBytes.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 public key, got ${rawBytes?.length ?? 0}`);
  }
  const der = Buffer.concat([ED25519_SPKI_PREFIX, rawBytes]);
  return crypto.createPublicKey({ key: der, format: "der", type: "spki" });
}

/**
 * Create a Node.js KeyObject for a raw 32-byte Ed25519 private seed.
 */
export function ed25519PrivateKeyFromSeed(seedBytes) {
  if (!Buffer.isBuffer(seedBytes) || seedBytes.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 seed, got ${seedBytes?.length ?? 0}`);
  }
  const der = Buffer.concat([ED25519_PKCS8_PREFIX, seedBytes]);
  return crypto.createPrivateKey({ key: der, format: "der", type: "pkcs8" });
}

/**
 * Sign a UTF-8 preimage with a 32-byte hex Ed25519 seed and return 128-char lowercase hex signature.
 */
export function signEd25519Hex(preimage, seedHex) {
  const cleanHex = String(seedHex || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
    throw new Error("Ed25519 private seed must be 64 lowercase hex characters (32 bytes)");
  }
  const privKey = ed25519PrivateKeyFromSeed(Buffer.from(cleanHex, "hex"));
  const sig = crypto.sign(null, Buffer.from(preimage, "utf8"), privKey);
  return sig.toString("hex");
}

/**
 * Minimal RFC-8259 JSON tokenizer/parser that preserves exact raw number literals
 * (e.g. `0.0`, `167.0`) so Rust/Python float canonical JSON matches byte-for-byte in JS.
 */
export function canonicalizeRawJson(rawText, dropTopLevelKeys = new Set()) {
  let i = 0;
  const n = rawText.length;
  const skipWs = () => {
    while (i < n && (rawText[i] === " " || rawText[i] === "\t" || rawText[i] === "\n" || rawText[i] === "\r")) i++;
  };
  const parseString = () => {
    const start = i;
    i++; // opening quote
    while (i < n) {
      if (rawText[i] === "\\") { i += 2; continue; }
      if (rawText[i] === '"') { i++; return rawText.slice(start, i); }
      i++;
    }
    throw new Error("Unterminated JSON string");
  };
  const parseValue = (isTopLevel = false) => {
    skipWs();
    const ch = rawText[i];
    if (ch === '"') return parseString();
    if (ch === "{") {
      i++;
      skipWs();
      const entries = [];
      if (rawText[i] === "}") { i++; return "{}"; }
      while (i < n) {
        skipWs();
        const rawKey = parseString();
        const keyName = JSON.parse(rawKey);
        skipWs();
        if (rawText[i] !== ":") throw new Error(`Expected ':' at ${i}`);
        i++;
        const val = parseValue(false);
        if (!isTopLevel || !dropTopLevelKeys.has(keyName)) {
          entries.push([keyName, `${rawKey}:${val}`]);
        }
        skipWs();
        if (rawText[i] === ",") { i++; continue; }
        if (rawText[i] === "}") { i++; break; }
        throw new Error(`Expected ',' or '}' at ${i}`);
      }
      entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
      return "{" + entries.map((e) => e[1]).join(",") + "}";
    }
    if (ch === "[") {
      i++;
      skipWs();
      const items = [];
      if (rawText[i] === "]") { i++; return "[]"; }
      while (i < n) {
        items.push(parseValue(false));
        skipWs();
        if (rawText[i] === ",") { i++; continue; }
        if (rawText[i] === "]") { i++; break; }
        throw new Error(`Expected ',' or ']' at ${i}`);
      }
      return "[" + items.join(",") + "]";
    }
    // Number, boolean, or null — preserve exact raw token
    const start = i;
    while (i < n && !",}] \t\n\r".includes(rawText[i])) i++;
    return rawText.slice(start, i);
  };
  return parseValue(true);
}

/**
 * Verify an agent-arena SignedMatchReceipt completely offline.
 * Accepts either a parsed object or raw JSON text (raw text preserves `.0` floats byte-for-byte).
 */
export function verifyArenaReceipt(receiptOrRaw, expectedPubkeyBase64 = null) {
  const isRaw = typeof receiptOrRaw === "string";
  let receipt;
  try {
    receipt = isRaw ? JSON.parse(receiptOrRaw) : receiptOrRaw;
  } catch (err) {
    return { valid: false, error: `Invalid JSON: ${err.message}` };
  }
  if (!receipt || typeof receipt !== "object") {
    return { valid: false, error: "Receipt must be a JSON object" };
  }
  const sigB64 = receipt.signature;
  const pubB64 = expectedPubkeyBase64 || receipt.public_key_base64;
  if (!sigB64 || !pubB64) {
    return { valid: false, error: "Missing signature or public_key_base64" };
  }

  try {
    const pubRaw = Buffer.from(pubB64, "base64");
    const sigRaw = Buffer.from(sigB64, "base64");
    const pubKey = ed25519PublicKeyFromRaw(pubRaw);

    const dropSets = [
      ["arena_v1", new Set(["signature", "algorithm", "public_key_base64"])],
      ["payload_only", new Set(["signature", "key_id", "algorithm", "public_key_base64"])],
      ["minus_signature", new Set(["signature"])],
    ];

    let valid = false;
    let mode = "none";
    let matchedCanonical = "";

    for (const [label, dropSet] of dropSets) {
      let canonical;
      if (isRaw) {
        canonical = canonicalizeRawJson(receiptOrRaw, dropSet);
      } else {
        const obj = {};
        for (const [k, v] of Object.entries(receipt)) {
          if (!dropSet.has(k)) obj[k] = v;
        }
        canonical = canonicalJson(obj);
      }
      if (crypto.verify(null, Buffer.from(canonical, "utf8"), pubKey, sigRaw)) {
        valid = true;
        mode = label;
        matchedCanonical = canonical;
        break;
      }
      if (!matchedCanonical) matchedCanonical = canonical;
    }

    const sha256 = crypto.createHash("sha256").update(matchedCanonical, "utf8").digest("hex");
    const pubkeyMatchesExpected = expectedPubkeyBase64
      ? receipt.public_key_base64 === expectedPubkeyBase64
      : true;

    return {
      valid: valid && pubkeyMatchesExpected,
      signature_valid: valid,
      pubkey_matches_expected: pubkeyMatchesExpected,
      canonical_mode: mode,
      match_id: receipt.match_id || null,
      challenge_id: receipt.challenge_id || null,
      winner: receipt.winner || null,
      winner_agent_id: receipt.winner_agent_id || null,
      key_id: receipt.key_id || null,
      issued_at: receipt.issued_at || null,
      payload_sha256: sha256,
    };
  } catch (err) {
    return { valid: false, error: `Ed25519 verification error: ${err.message}` };
  }
}

/**
 * Build exact canonical compute-wager preimage (UTF-8, \n-delimited, NO trailing newline).
 */
export function buildWagerPreimage(action, params = {}) {
  const toMicro = (usd) => {
    const n = Number(usd);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`Invalid USD amount: ${usd}`);
    }
    return String(Math.round(n * 1_000_000));
  };

  if (action === "propose_v2") {
    const {
      party_a,
      party_b,
      party_a_stake_usd,
      party_b_stake_usd = 0,
      lockdown_duration_sec = 3600,
      expires_at,
      oracle_pubkey_hex,
      contract_kind = "wager",
      memo = "",
    } = params;

    if (!party_a || !party_b || !expires_at || !oracle_pubkey_hex) {
      throw new Error("propose_v2 requires party_a, party_b, expires_at, oracle_pubkey_hex");
    }
    if (contract_kind !== "wager" && contract_kind !== "sla_bond") {
      throw new Error("contract_kind must be 'wager' or 'sla_bond'");
    }
    const oracleHex = String(oracle_pubkey_hex).trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(oracleHex)) {
      throw new Error("oracle_pubkey_hex must be 64 lowercase hex characters");
    }

    return [
      "compute-wager:v2:propose",
      String(party_a),
      String(party_b),
      toMicro(party_a_stake_usd),
      toMicro(party_b_stake_usd),
      String(Math.trunc(Number(lockdown_duration_sec))),
      String(expires_at),
      oracleHex,
      contract_kind,
      String(memo ?? ""),
    ].join("\n");
  }

  if (action === "accept_v1") {
    const { wager_id, party_b } = params;
    if (!wager_id || !party_b) {
      throw new Error("accept_v1 requires wager_id and party_b");
    }
    return ["compute-wager:v1:accept", String(wager_id), String(party_b)].join("\n");
  }

  if (action === "settle_v1") {
    const { wager_id, outcome, proof_url = "" } = params;
    if (!wager_id || !["party_a", "party_b", "draw"].includes(outcome)) {
      throw new Error("settle_v1 requires wager_id and outcome ('party_a'|'party_b'|'draw')");
    }
    return [
      "compute-wager:v1:settle",
      String(wager_id),
      String(outcome),
      String(proof_url ?? ""),
    ].join("\n");
  }

  throw new Error(`Unknown action '${action}'. Use 'propose_v2', 'accept_v1', or 'settle_v1'.`);
}

export default function (pi) {
  pi.registerTool({
    name: "arena_verify_receipt",
    label: "Verify Arena Receipt",
    description:
      "Fetch and cryptographically verify an agent-arena SignedMatchReceipt offline using Ed25519 (Node 22 node:crypto).",
    parameters: {
      type: "object",
      properties: {
        match_id: { type: "string", description: "Arena match ID (e.g. m_10baaf763452)" },
        arena_url: { type: "string", description: "Arena base URL (default: http://agent-arena:8080)" },
      },
      required: ["match_id"],
    },
    async execute(_toolCallId, params) {
      const base = (params.arena_url || "http://agent-arena:8080").replace(/\/+$/, "");
      const [recRes, keyRes] = await Promise.all([
        fetch(`${base}/api/matches/${encodeURIComponent(params.match_id)}/receipt`, {
          signal: AbortSignal.timeout(8000),
        }),
        fetch(`${base}/.well-known/arena-pubkey.json`, {
          signal: AbortSignal.timeout(8000),
        }),
      ]);
      if (!recRes.ok) {
        return {
          content: [{ type: "text", text: `Failed to fetch receipt: HTTP ${recRes.status}` }],
          details: { ok: false, status: recRes.status },
        };
      }
      const rawReceiptText = await recRes.text();
      let expectedPub = null;
      if (keyRes.ok) {
        const keyDoc = await keyRes.json();
        expectedPub = keyDoc.public_key_base64 || null;
      }
      const result = verifyArenaReceipt(rawReceiptText, expectedPub);
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        details: result,
      };
    },
  });

  pi.registerTool({
    name: "wager_sign_preimage",
    label: "Build & Sign Compute-Wager Preimage",
    description:
      "Construct exact canonical compute-wager v2 propose / v1 accept / v1 settle preimages (micro-USD, no trailing newline) and optionally sign with a 32-byte hex Ed25519 seed.",
    parameters: {
      type: "object",
      properties: {
        action: { type: "string", description: "'propose_v2' | 'accept_v1' | 'settle_v1'" },
        params_json: {
          type: "string",
          description: "JSON string of action parameters (party_a, party_b, wager_id, etc.)",
        },
        seed_hex: {
          type: "string",
          description: "Optional 64-char hex Ed25519 seed to sign the preimage",
        },
      },
      required: ["action", "params_json"],
    },
    async execute(_toolCallId, params) {
      const parsed = JSON.parse(params.params_json);
      const preimage = buildWagerPreimage(params.action, parsed);
      const sha256 = crypto.createHash("sha256").update(preimage, "utf8").digest("hex");
      const out = { ok: true, action: params.action, preimage, sha256 };
      if (params.seed_hex) {
        out.signature_hex = signEd25519Hex(preimage, params.seed_hex);
      }
      return {
        content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
        details: out,
      };
    },
  });
}
