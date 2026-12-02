// Re-upgrades the admin wallet to PRO under the new two-tier instruction
// (tier is now an explicit argument: Basic=1, Pro=2) - confirms the new
// on-chain schema round-trips correctly end to end.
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

const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");
const PRO_TIER_BYTE = 2; // Free=0, Basic=1, Pro=2

function anchorDiscriminator(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const wallet = Keypair.fromSecretKey(secretKey);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

const [subscriptionPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("subscription"), wallet.publicKey.toBytes()],
  PROGRAM_ID
);
const [treasuryPda] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);

const data = Buffer.concat([anchorDiscriminator("upgrade_subscription"), Buffer.from([PRO_TIER_BYTE])]);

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
const signature = await sendAndConfirmTransaction(connection, tx, [wallet]);

console.log("Wallet:", wallet.publicKey.toBase58());
console.log("upgrade_subscription (tier=Pro) succeeded.");
console.log("Signature:", signature);
