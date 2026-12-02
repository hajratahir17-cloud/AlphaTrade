// One-off script: mints the xGOLD SPL token, gives the admin wallet an
// initial supply, then calls the deployed program's initialize_pool
// instruction to stand up the single SOL/xGOLD pool, seeded from that
// same admin wallet. Mirrors initialize-config.mjs's style (plain
// @solana/web3.js + a hand-built Anchor instruction, no IDL parsing)
// plus @solana/spl-token for the token-creation half.
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
  createMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");

// xGOLD uses the same 6 decimals as USDC/most SPL tokens - an arbitrary
// but conventional choice, not tied to anything about real gold.
const GOLD_DECIMALS = 6;
const TOTAL_SUPPLY_MINTED = 1_000_000n * 10n ** BigInt(GOLD_DECIMALS); // 1,000,000 xGOLD

// What actually goes INTO the pool at seed time - the rest of the minted
// supply stays in the admin's wallet for later add_liquidity calls or
// just to have on hand for testing.
const SEED_SOL_LAMPORTS = 1_000_000_000n; // 1 devnet SOL
const SEED_GOLD_AMOUNT = 1_000n * 10n ** BigInt(GOLD_DECIMALS); // 1,000 xGOLD

function anchorDiscriminator(instructionName) {
  return createHash("sha256").update(`global:${instructionName}`).digest().subarray(0, 8);
}

function u64LeBuffer(value) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value);
  return buf;
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const admin = Keypair.fromSecretKey(secretKey);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

console.log("Admin wallet:", admin.publicKey.toBase58());

console.log("\nCreating xGOLD mint...");
const goldMint = await createMint(
  connection,
  admin, // payer
  admin.publicKey, // mint authority
  null, // no freeze authority needed for a demo token
  GOLD_DECIMALS
);
console.log("  xGOLD mint:", goldMint.toBase58());

console.log("\nCreating admin's xGOLD token account...");
const adminGoldAccount = await getOrCreateAssociatedTokenAccount(connection, admin, goldMint, admin.publicKey);
console.log("  Admin xGOLD account:", adminGoldAccount.address.toBase58());

console.log(`\nMinting ${TOTAL_SUPPLY_MINTED / 10n ** BigInt(GOLD_DECIMALS)} xGOLD to admin...`);
await mintTo(connection, admin, goldMint, adminGoldAccount.address, admin, TOTAL_SUPPLY_MINTED);
console.log("  Mint complete.");

const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
const [poolPda] = PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID);
// true = allow the owner to be a PDA (off the ed25519 curve), which the
// pool authority always is - a normal wallet-owned ATA would never need this.
const goldVault = getAssociatedTokenAddressSync(goldMint, poolPda, true);

console.log("\nCalling initialize_pool...");
console.log("  Config PDA:", configPda.toBase58());
console.log("  Pool PDA:  ", poolPda.toBase58());
console.log("  Gold vault:", goldVault.toBase58());

const data = Buffer.concat([
  anchorDiscriminator("initialize_pool"),
  u64LeBuffer(SEED_SOL_LAMPORTS),
  u64LeBuffer(SEED_GOLD_AMOUNT),
]);

const ix = new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: configPda, isSigner: false, isWritable: false },
    { pubkey: admin.publicKey, isSigner: true, isWritable: true },
    { pubkey: poolPda, isSigner: false, isWritable: true },
    { pubkey: goldMint, isSigner: false, isWritable: false },
    { pubkey: goldVault, isSigner: false, isWritable: true },
    { pubkey: adminGoldAccount.address, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data,
});

const tx = new Transaction().add(ix);
const signature = await sendAndConfirmTransaction(connection, tx, [admin]);

console.log("\ninitialize_pool succeeded.");
console.log("  xGOLD mint:  ", goldMint.toBase58());
console.log("  Pool PDA:    ", poolPda.toBase58());
console.log("  Gold vault:  ", goldVault.toBase58());
console.log("  Seeded with:", Number(SEED_SOL_LAMPORTS) / 1e9, "SOL +", Number(SEED_GOLD_AMOUNT) / 10 ** GOLD_DECIMALS, "xGOLD");
console.log("  Transaction: ", signature);
console.log(`  Explorer:     https://explorer.solana.com/tx/${signature}?cluster=devnet`);
