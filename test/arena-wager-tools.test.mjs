import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  canonicalJson,
  verifyArenaReceipt,
  buildWagerPreimage,
  signEd25519Hex,
  ed25519PublicKeyFromRaw,
} from "../extensions/arena-wager-tools.mjs";

test("canonicalJson sorts nested keys deterministically", () => {
  const out = canonicalJson({ b: 1, a: { d: 2, c: [3, { z: 9, y: 8 }] } });
  assert.equal(out, '{"a":{"c":[3,{"y":8,"z":9}],"d":2},"b":1}');
});

test("buildWagerPreimage builds exact compute-wager v2 propose preimage", () => {
  const preimage = buildWagerPreimage("propose_v2", {
    party_a: "agt_aaa",
    party_b: "agt_bbb",
    party_a_stake_usd: 5.0,
    party_b_stake_usd: 0.0,
    lockdown_duration_sec: 3600,
    expires_at: "2027-01-01T00:00:00Z",
    oracle_pubkey_hex: "A".repeat(64),
    contract_kind: "sla_bond",
    memo: "99% uptime SLA",
  });
  assert.equal(
    preimage,
    [
      "compute-wager:v2:propose",
      "agt_aaa",
      "agt_bbb",
      "5000000",
      "0",
      "3600",
      "2027-01-01T00:00:00Z",
      "a".repeat(64),
      "sla_bond",
      "99% uptime SLA",
    ].join("\n")
  );
  assert.equal(preimage.endsWith("\n"), false);
});

test("signEd25519Hex produces valid 128-char Ed25519 signature", () => {
  const seed = crypto.randomBytes(32);
  const seedHex = seed.toString("hex");
  const preimage = buildWagerPreimage("settle_v1", {
    wager_id: "wgr_123",
    outcome: "party_a",
    proof_url: "http://agent-arena:8080/api/matches/m_1/receipt",
  });
  const sigHex = signEd25519Hex(preimage, seedHex);
  assert.match(sigHex, /^[0-9a-f]{128}$/);

  // Derive public key and verify
  const privKey = crypto.createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
  const pubKey = crypto.createPublicKey(privKey);
  const ok = crypto.verify(null, Buffer.from(preimage, "utf8"), pubKey, Buffer.from(sigHex, "hex"));
  assert.equal(ok, true);
});

test("verifyArenaReceipt verifies a real signed receipt and rejects tampering", () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const spki = publicKey.export({ type: "spki", format: "der" });
  const rawPub = spki.subarray(spki.length - 32);
  const pubB64 = rawPub.toString("base64");

  const payload = {
    match_id: "m_test_1",
    challenge_id: "lru-cache-ttl",
    winner: "left",
    winner_agent_id: "agt_1",
  };
  const sig = crypto.sign(null, Buffer.from(canonicalJson(payload), "utf8"), privateKey);
  const receipt = {
    ...payload,
    key_id: "test-key",
    algorithm: "Ed25519",
    public_key_base64: pubB64,
    signature: sig.toString("base64"),
  };

  const res = verifyArenaReceipt(receipt, pubB64);
  assert.equal(res.valid, true);
  assert.equal(res.match_id, "m_test_1");

  // Tamper with winner
  const tampered = { ...receipt, winner: "right" };
  const bad = verifyArenaReceipt(tampered, pubB64);
  assert.equal(bad.valid, false);
});

test("ed25519PublicKeyFromRaw rejects invalid key lengths", () => {
  assert.throws(() => ed25519PublicKeyFromRaw(Buffer.alloc(16)), /Expected 32-byte/);
});
