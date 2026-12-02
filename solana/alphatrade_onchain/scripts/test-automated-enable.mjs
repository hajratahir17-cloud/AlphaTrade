// Exercises the real backend auth + enable flow end-to-end using the
// admin keypair (now Pro-tier) - same challenge/sign/verify dance the
// frontend's useWalletAuth hook does in the browser, just scripted.
import nacl from "tweetnacl";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");
const API_BASE = "http://localhost:8000";

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const keypair = nacl.sign.keyPair.fromSecretKey(secretKey);
const walletBase58 = (await import("@solana/web3.js")).PublicKey.default
  ? null
  : null; // placeholder, replaced below

import { PublicKey, Keypair } from "@solana/web3.js";
const solanaKeypair = Keypair.fromSecretKey(secretKey);
const wallet = solanaKeypair.publicKey.toBase58();

console.log("Wallet:", wallet);

const challengeRes = await fetch(`${API_BASE}/api/auth/challenge?wallet=${encodeURIComponent(wallet)}`);
const { message } = await challengeRes.json();
console.log("Challenge message:", message);

const signature = nacl.sign.detached(new TextEncoder().encode(message), solanaKeypair.secretKey);
const signatureBase64 = Buffer.from(signature).toString("base64");

const verifyRes = await fetch(`${API_BASE}/api/auth/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ wallet, signature: signatureBase64 }),
});
const verifyBody = await verifyRes.json();
console.log("Verify response:", verifyBody);
if (!verifyRes.ok) throw new Error("auth verify failed");
const sessionToken = verifyBody.session_token;

const enableRes = await fetch(`${API_BASE}/api/automated-portfolio/enable`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ session_token: sessionToken }),
});
const enableBody = await enableRes.json();
console.log("Enable response status:", enableRes.status);
console.log("Enable response body:", JSON.stringify(enableBody, null, 2));
