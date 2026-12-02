// One-off script: calls the deployed program's initialize_config instruction
// exactly once, setting whoever runs this (our devnet wallet) as the
// permanent admin authority allowed to withdraw the treasury later.
//
// Deliberately plain @solana/web3.js rather than the full Anchor client
// library - this program takes zero arguments for this instruction, so all
// that's actually needed is Anchor's 8-byte instruction "discriminator"
// (computed the same way Anchor itself does: sha256("global:<name>")'s
// first 8 bytes) plus the right account list, no IDL parsing required.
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
// Relative to this script's own location rather than a hardcoded absolute
// path, so this runs correctly whether invoked from WSL or native Windows.
const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");

function anchorDiscriminator(instructionName) {
  return createHash("sha256").update(`global:${instructionName}`).digest().subarray(0, 8);
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const deployer = Keypair.fromSecretKey(secretKey);

const [configPda] = PublicKey.findProgramAddressSync(
  [Buffer.from("config")],
  PROGRAM_ID
);

const connection = new Connection("https://api.devnet.solana.com", "confirmed");

const ix = new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: deployer.publicKey, isSigner: true, isWritable: true },
    { pubkey: configPda, isSigner: false, isWritable: true },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data: Buffer.from(anchorDiscriminator("initialize_config")),
});

const tx = new Transaction().add(ix);
const signature = await sendAndConfirmTransaction(connection, tx, [deployer]);

console.log("initialize_config succeeded.");
console.log("  Admin authority:", deployer.publicKey.toBase58());
console.log("  Config PDA:     ", configPda.toBase58());
console.log("  Transaction:    ", signature);
console.log(`  Explorer:        https://explorer.solana.com/tx/${signature}?cluster=devnet`);
