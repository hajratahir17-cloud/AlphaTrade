// A single, persistent devnet wallet you control - run one command at a
// time and watch each real on-chain action happen, the way an actual
// user would: create wallet -> get funded -> pay for a tier -> buy gold
// -> sell gold -> check balances. The keypair is saved to
// my-test-wallet-keypair.json (gitignored, same pattern as every other
// *-keypair.json in this repo) so it's the SAME wallet across every run.
//
// Usage (from this scripts/ folder, inside WSL):
//   node my-wallet-test.mjs create
//   node my-wallet-test.mjs fund
//   node my-wallet-test.mjs balance
//   node my-wallet-test.mjs pay-tier basic|pro|premium
//   node my-wallet-test.mjs buy-gold 0.05        (spends 0.05 SOL for xGOLD)
//   node my-wallet-test.mjs sell-gold 10          (sells 10 xGOLD for SOL)
//   node my-wallet-test.mjs record-trade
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
  getOrCreateAssociatedTokenAccount,
  getAccount,
} from "@solana/spl-token";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const WALLET_PATH = join(HERE, "my-test-wallet-keypair.json");
const ADMIN_KEYPAIR_PATH = join(HERE, "..", "..", "alphatrade-devnet.json");
const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const API_BASE = "http://localhost:8000";

const TIER_BYTES = { basic: 1, pro: 2, premium: 3 };
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

function explorer(sig) {
  return `https://explorer.solana.com/tx/${sig}?cluster=devnet`;
}
function anchorDiscriminator(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}
function u64LeBuffer(value) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(value));
  return buf;
}
function loadWallet() {
  if (!existsSync(WALLET_PATH)) {
    console.log("No wallet yet - run: node my-wallet-test.mjs create");
    process.exit(1);
  }
  const secretKey = Uint8Array.from(JSON.parse(readFileSync(WALLET_PATH, "utf-8")));
  return Keypair.fromSecretKey(secretKey);
}
function loadAdmin() {
  const secretKey = Uint8Array.from(JSON.parse(readFileSync(ADMIN_KEYPAIR_PATH, "utf-8")));
  return Keypair.fromSecretKey(secretKey);
}
async function livePoolGoldMint() {
  const [poolPda] = PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID);
  const poolAccountInfo = await connection.getAccountInfo(poolPda);
  if (!poolAccountInfo) throw new Error("Pool not initialized yet - run setup-pool.mjs first.");
  // Pool layout: 8-byte discriminator, then gold_mint (32 bytes) - read
  // straight from the live account instead of hardcoding a mint address,
  // so this always matches whatever pool is actually deployed right now.
  const goldMint = new PublicKey(poolAccountInfo.data.subarray(8, 40));
  return { poolPda, goldMint };
}

const [action, ...args] = process.argv.slice(2);

if (action === "create") {
  if (existsSync(WALLET_PATH)) {
    const existing = loadWallet();
    console.log("Wallet already exists:", existing.publicKey.toBase58());
  } else {
    const wallet = Keypair.generate();
    writeFileSync(WALLET_PATH, JSON.stringify(Array.from(wallet.secretKey)));
    console.log("Created new test wallet:", wallet.publicKey.toBase58());
    console.log("Saved to:", WALLET_PATH, "(this is now YOUR persistent test wallet)");
  }
} else if (action === "fund") {
  const wallet = loadWallet();
  const admin = loadAdmin();
  const lamports = args[0] ? Math.round(Number(args[0]) * 1e9) : 1_000_000_000; // default 1 SOL
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: wallet.publicKey, lamports })
  );
  const sig = await sendAndConfirmTransaction(connection, tx, [admin]);
  console.log(`Sent ${lamports / 1e9} SOL from admin to your wallet.`);
  console.log("Signature:", sig);
  console.log("Explorer:  ", explorer(sig));
} else if (action === "balance") {
  const wallet = loadWallet();
  const solBalance = await connection.getBalance(wallet.publicKey);
  console.log("Wallet:", wallet.publicKey.toBase58());
  console.log("SOL balance:", solBalance / 1e9);
  try {
    const { goldMint } = await livePoolGoldMint();
    const ata = getAssociatedTokenAddressSync(goldMint, wallet.publicKey);
    const account = await getAccount(connection, ata);
    console.log("xGOLD balance:", Number(account.amount) / 1e6);
  } catch {
    console.log("xGOLD balance: 0 (no token account yet - run buy-gold first)");
  }
} else if (action === "pay-tier") {
  const tierName = (args[0] || "").toLowerCase();
  if (!(tierName in TIER_BYTES)) {
    console.log("Usage: node my-wallet-test.mjs pay-tier basic|pro|premium");
    process.exit(1);
  }
  const wallet = loadWallet();
  const [subscriptionPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("subscription"), wallet.publicKey.toBytes()],
    PROGRAM_ID
  );
  const [treasuryPda] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);
  const data = Buffer.concat([anchorDiscriminator("upgrade_subscription"), Buffer.from([TIER_BYTES[tierName]])]);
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
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [wallet]);
  console.log(`Paid for ${tierName.toUpperCase()} tier.`);
  console.log("Signature:", sig);
  console.log("Explorer:  ", explorer(sig));
} else if (action === "buy-gold" || action === "sell-gold") {
  const solOrGoldAmount = Number(args[0]);
  if (!solOrGoldAmount || solOrGoldAmount <= 0) {
    console.log(`Usage: node my-wallet-test.mjs ${action} <amount>`);
    process.exit(1);
  }
  const wallet = loadWallet();
  const { poolPda, goldMint } = await livePoolGoldMint();
  const goldVault = getAssociatedTokenAddressSync(goldMint, poolPda, true);
  const [treasuryPda] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);
  const traderGoldAccount = (
    await getOrCreateAssociatedTokenAccount(connection, wallet, goldMint, wallet.publicKey)
  ).address;

  const direction = action === "buy-gold" ? 0 : 1; // 0 = SolToGold, 1 = GoldToSol
  const amountIn = action === "buy-gold" ? u64LeBuffer(Math.round(solOrGoldAmount * 1e9)) : u64LeBuffer(Math.round(solOrGoldAmount * 1e6));
  const minAmountOut = u64LeBuffer(0); // 0 = accept any price for this manual test; a real UI would quote first

  const data = Buffer.concat([anchorDiscriminator("swap"), Buffer.from([direction]), amountIn, minAmountOut]);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
      { pubkey: poolPda, isSigner: false, isWritable: true },
      { pubkey: goldVault, isSigner: false, isWritable: true },
      { pubkey: goldMint, isSigner: false, isWritable: false },
      { pubkey: treasuryPda, isSigner: false, isWritable: true },
      { pubkey: traderGoldAccount, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [wallet]);
  console.log(action === "buy-gold" ? `Swapped ${solOrGoldAmount} SOL for xGOLD.` : `Swapped ${solOrGoldAmount} xGOLD for SOL.`);
  console.log("Signature:", sig);
  console.log("Explorer:  ", explorer(sig));
} else if (action === "record-trade") {
  const wallet = loadWallet();
  const [traderCounterPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("trader_counter"), wallet.publicKey.toBytes()],
    PROGRAM_ID
  );
  const counterInfo = await connection.getAccountInfo(traderCounterPda);
  // trade_count is the last 8 bytes of TraderCounter (after the 8-byte
  // discriminator + 32-byte trader pubkey) - 0 if the account doesn't exist yet.
  const tradeCount = counterInfo ? counterInfo.data.readBigUInt64LE(40) : 0n;
  const [tradeRecordPda] = PublicKey.findProgramAddressSync(
    [Buffer.from("trade"), wallet.publicKey.toBytes(), u64LeBuffer(tradeCount)],
    PROGRAM_ID
  );
  const data = Buffer.concat([
    anchorDiscriminator("record_trade"),
    Buffer.from([0]), // action: 0 = Buy, 1 = Sell
    u64LeBuffer(10000), // usd_amount in cents: $100.00
    u64LeBuffer(419587), // price in cents: $4,195.87 (example)
    u64LeBuffer(2384), // gold_units in micro-units
  ]);
  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
      { pubkey: traderCounterPda, isSigner: false, isWritable: true },
      { pubkey: tradeRecordPda, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
  const sig = await sendAndConfirmTransaction(connection, new Transaction().add(ix), [wallet]);
  console.log("Recorded a trade on-chain (trade_index", tradeCount.toString() + ").");
  console.log("Signature:", sig);
  console.log("Explorer:  ", explorer(sig));
} else {
  console.log(`Unknown action: ${action}

Usage:
  node my-wallet-test.mjs create
  node my-wallet-test.mjs fund [sol_amount]
  node my-wallet-test.mjs balance
  node my-wallet-test.mjs pay-tier basic|pro|premium
  node my-wallet-test.mjs buy-gold <sol_amount>
  node my-wallet-test.mjs sell-gold <gold_amount>
  node my-wallet-test.mjs record-trade`);
}
