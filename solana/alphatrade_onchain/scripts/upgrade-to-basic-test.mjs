// Upgrades a fresh throwaway keypair to BASIC (airdropped devnet SOL),
// then confirms the backend reads it as BASIC and that manual trading's
// 403 gate now admits it.
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import nacl from "tweetnacl";

const ADMIN_KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");

const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const BASIC_TIER_BYTE = 1;
const API_BASE = "http://localhost:8000";

function anchorDiscriminator(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

const connection = new Connection("https://api.devnet.solana.com", "confirmed");
const wallet = Keypair.generate();
console.log("New test wallet:", wallet.publicKey.toBase58());

console.log("Funding from admin wallet (devnet faucet is closed)...");
const adminSecretKey = Uint8Array.from(JSON.parse(readFileSync(ADMIN_KEYPAIR_PATH, "utf-8")));
const admin = Keypair.fromSecretKey(adminSecretKey);
const fundTx = new Transaction().add(
  SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: wallet.publicKey, lamports: 200_000_000 })
);
await sendAndConfirmTransaction(connection, fundTx, [admin]);
console.log("Funded. Balance:", (await connection.getBalance(wallet.publicKey)) / 1e9, "SOL");

const [subscriptionPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("subscription"), wallet.publicKey.toBytes()],
  PROGRAM_ID
);
const [treasuryPda] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);

const data = Buffer.concat([anchorDiscriminator("upgrade_subscription"), Buffer.from([BASIC_TIER_BYTE])]);
const ix = new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
    { pubkey: subscriptionPda, isSigner: false, isWritable: true },
    { pubkey: treasuryPda, isSigner: false, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data,
});

const tx = new Transaction().add(ix);
const sig = await sendAndConfirmTransaction(connection, tx, [wallet]);
console.log("upgrade_subscription (tier=Basic) succeeded. Signature:", sig);

const subRes = await fetch(`${API_BASE}/api/subscription?wallet=${wallet.publicKey.toBase58()}`);
console.log("Backend tier check:", JSON.stringify(await subRes.json()));

// Now exercise the real auth + manual-buy flow to confirm BASIC is accepted.
const challengeRes = await fetch(`${API_BASE}/api/auth/challenge?wallet=${wallet.publicKey.toBase58()}`);
const { message } = await challengeRes.json();
const signature = nacl.sign.detached(new TextEncoder().encode(message), wallet.secretKey);
const signatureBase64 = Buffer.from(signature).toString("base64");

const verifyRes = await fetch(`${API_BASE}/api/auth/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ wallet: wallet.publicKey.toBase58(), signature: signatureBase64 }),
});
const { session_token } = await verifyRes.json();

const buyRes = await fetch(`${API_BASE}/api/manual-portfolio/buy`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ usd_amount: 100, session_token }),
});
console.log("Manual buy status:", buyRes.status);
console.log("Manual buy body:", JSON.stringify(await buyRes.json(), null, 2));
