// Exercises the real alert creation + check flow end-to-end using the
// admin keypair (already Pro-tier from the earlier test).
import nacl from "tweetnacl";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Keypair } from "@solana/web3.js";

const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");
const API_BASE = "http://localhost:8000";

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const solanaKeypair = Keypair.fromSecretKey(secretKey);
const wallet = solanaKeypair.publicKey.toBase58();

const challengeRes = await fetch(`${API_BASE}/api/auth/challenge?wallet=${encodeURIComponent(wallet)}`);
const { message } = await challengeRes.json();

const signature = nacl.sign.detached(new TextEncoder().encode(message), solanaKeypair.secretKey);
const signatureBase64 = Buffer.from(signature).toString("base64");

const verifyRes = await fetch(`${API_BASE}/api/auth/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ wallet, signature: signatureBase64 }),
});
const { session_token: sessionToken } = await verifyRes.json();

// Create an alert deliberately set to a threshold that will trigger
// immediately on the next check (current gold price is ~$3800-3900,
// so "price_above 1" always fires right away - proves the full pipeline).
const createRes = await fetch(`${API_BASE}/api/alerts`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ session_token: sessionToken, metric: "price_above", threshold: 1 }),
});
console.log("Create alert status:", createRes.status);
console.log("Create alert body:", JSON.stringify(await createRes.json(), null, 2));

const listRes = await fetch(`${API_BASE}/api/alerts?wallet=${encodeURIComponent(wallet)}`);
console.log("Alerts list:", JSON.stringify(await listRes.json(), null, 2));
