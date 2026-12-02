// One-off fix: the original seed ratio (1 SOL : 1,000 xGOLD) and the
// arbitrage bot's target price (1,000 xGOLD = 1 oz of real gold, at an
// assumed $150/SOL) had no relationship to each other, which showed up
// immediately as a ~96% spread the bot could never realistically close.
// This drains the pool back to the admin and reseeds it AT today's real
// target ratio - fetched live, not hardcoded - so the bot starts near
// equilibrium and only has to correct small, realistic drift from here.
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
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const GOLD_MINT = new PublicKey("5vWyygi5XWyztkjwmbkZ1KpRVso1h31vpL8tEzT3TswK");
const GOLD_DECIMALS = 6;
const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");

// Must match arbitrage-bot.mjs's own constants exactly, or the bot will
// see a drift from the moment it starts.
const ASSUMED_SOL_USD_PRICE = 150;
const XGOLD_PER_OUNCE = 1_000;
const NEW_SEED_GOLD_XGOLD = 100; // a round, fixed amount of xGOLD to seed with

function anchorDiscriminator(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}
function u64LeBuffer(value) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value);
  return buf;
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const admin = Keypair.fromSecretKey(secretKey);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

const [configPda] = PublicKey.findProgramAddressSync([Buffer.from("config")], PROGRAM_ID);
const [poolPda] = PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID);
const goldVault = getAssociatedTokenAddressSync(GOLD_MINT, poolPda, true);
const adminGoldAccount = getAssociatedTokenAddressSync(GOLD_MINT, admin.publicKey, false);

async function getPoolReserves() {
  const rentExemptMinimum = await connection.getMinimumBalanceForRentExemption(8 + 32 + 32 + 1 + 8);
  const [poolInfo, vaultInfo] = await Promise.all([
    connection.getAccountInfo(poolPda),
    connection.getAccountInfo(goldVault),
  ]);
  const solReserve = BigInt(Math.max(0, poolInfo.lamports - rentExemptMinimum));
  const goldReserve = vaultInfo.data.readBigUInt64LE(64);
  return { solReserve, goldReserve };
}

async function removeLiquidity(solAmount, goldAmount) {
  const data = Buffer.concat([anchorDiscriminator("remove_liquidity"), u64LeBuffer(solAmount), u64LeBuffer(goldAmount)]);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: configPda, isSigner: false, isWritable: false },
      // authority and sol_destination are the same pubkey here (proceeds
      // go back to the admin itself) - it must be marked writable at
      // EVERY position it appears, or the runtime sees a "read-only"
      // account's balance change and rejects the whole instruction.
      { pubkey: admin.publicKey, isSigner: true, isWritable: true },
      { pubkey: poolPda, isSigner: false, isWritable: true },
      { pubkey: goldVault, isSigner: false, isWritable: true },
      { pubkey: admin.publicKey, isSigner: false, isWritable: true },
      { pubkey: adminGoldAccount, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  const tx = new Transaction().add(ix);
  return sendAndConfirmTransaction(connection, tx, [admin]);
}

async function addLiquidity(solAmount, goldAmount) {
  const data = Buffer.concat([anchorDiscriminator("add_liquidity"), u64LeBuffer(solAmount), u64LeBuffer(goldAmount)]);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: configPda, isSigner: false, isWritable: false },
      { pubkey: admin.publicKey, isSigner: true, isWritable: true },
      { pubkey: poolPda, isSigner: false, isWritable: true },
      { pubkey: goldVault, isSigner: false, isWritable: true },
      { pubkey: adminGoldAccount, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  const tx = new Transaction().add(ix);
  return sendAndConfirmTransaction(connection, tx, [admin]);
}

const liveRes = await fetch("http://localhost:8000/api/live-price");
if (!liveRes.ok) throw new Error(`live-price fetch failed: ${liveRes.status}`);
const { price: realGoldUsd } = await liveRes.json();

const targetPrice = (realGoldUsd / XGOLD_PER_OUNCE) / ASSUMED_SOL_USD_PRICE; // SOL per xGOLD
const newSeedSolAmount = targetPrice * NEW_SEED_GOLD_XGOLD;
const NEW_SEED_GOLD_AMOUNT = BigInt(NEW_SEED_GOLD_XGOLD) * 10n ** BigInt(GOLD_DECIMALS);
const NEW_SEED_SOL_LAMPORTS = BigInt(Math.round(newSeedSolAmount * 1e9));

console.log(`Real gold price: $${realGoldUsd.toFixed(2)}/oz -> target ${targetPrice.toFixed(8)} SOL/xGOLD`);
console.log(`New seed: ${Number(NEW_SEED_SOL_LAMPORTS) / 1e9} SOL : ${NEW_SEED_GOLD_XGOLD} xGOLD\n`);

const before = await getPoolReserves();
console.log("Current reserves:", Number(before.solReserve) / 1e9, "SOL /", Number(before.goldReserve) / 10 ** GOLD_DECIMALS, "xGOLD");

console.log("\nDraining pool back to admin (single combined call, now fixed)...");
const removeSig = await removeLiquidity(before.solReserve, before.goldReserve);
console.log("  remove_liquidity:", removeSig);

console.log(`\nReseeding at the corrected ratio (${Number(NEW_SEED_SOL_LAMPORTS) / 1e9} SOL : ${NEW_SEED_GOLD_XGOLD} xGOLD)...`);
const addSig = await addLiquidity(NEW_SEED_SOL_LAMPORTS, NEW_SEED_GOLD_AMOUNT);
console.log("  add_liquidity:", addSig);

const after = await getPoolReserves();
console.log("\nNew reserves:", Number(after.solReserve) / 1e9, "SOL /", Number(after.goldReserve) / 10 ** GOLD_DECIMALS, "xGOLD");
console.log("New pool price:", (Number(after.solReserve) / 1e9) / (Number(after.goldReserve) / 10 ** GOLD_DECIMALS), "SOL/xGOLD");
