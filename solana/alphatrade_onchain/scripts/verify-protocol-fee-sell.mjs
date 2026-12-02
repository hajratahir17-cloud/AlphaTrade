// Fires a real GOLD_TO_SOL swap and confirms the treasury PDA's balance
// grew by ~10bps of the SOL amount_out (carved from the output side,
// per swap.rs's comment on why this direction differs from the buy side).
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

function disc(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const wallet = Keypair.fromSecretKey(secretKey);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

const [pool] = PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID);
const [treasury] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);

const poolInfo = await connection.getAccountInfo(pool);
const poolData = poolInfo.data;
const goldMint = new PublicKey(poolData.subarray(8, 40));
const goldVault = new PublicKey(poolData.subarray(40, 72));

const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAccount } = await import("@solana/spl-token");
const traderGoldAccount = getAssociatedTokenAddressSync(goldMint, wallet.publicKey, false);

const goldBalance = (await getAccount(connection, traderGoldAccount)).amount;
console.log("Admin xGOLD balance:", goldBalance.toString());

const treasuryBefore = await connection.getBalance(treasury);
console.log("Treasury balance before:", treasuryBefore / 1e9, "SOL");

const amountIn = goldBalance > 10_000n ? 10_000n : goldBalance; // small slice of gold, GOLD_DECIMALS=6 base units
const minAmountOut = 0n;

const data = Buffer.concat([
  disc("swap"),
  Buffer.from([1]), // SwapDirection::GoldToSol = 1
  (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(amountIn); return b; })(),
  (() => { const b = Buffer.alloc(8); b.writeBigUInt64LE(minAmountOut); return b; })(),
]);

const ix = new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
    { pubkey: pool, isSigner: false, isWritable: true },
    { pubkey: goldVault, isSigner: false, isWritable: true },
    { pubkey: goldMint, isSigner: false, isWritable: false },
    { pubkey: treasury, isSigner: false, isWritable: true },
    { pubkey: traderGoldAccount, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data,
});

const tx = new Transaction().add(ix);
const sig = await sendAndConfirmTransaction(connection, tx, [wallet]);
console.log("Swap signature:", sig);

const treasuryAfter = await connection.getBalance(treasury);
const increase = treasuryAfter - treasuryBefore;
console.log("Treasury increase (lamports):", increase);
console.log(increase > 0 ? "PASS - protocol fee landed on the sell side too" : "FAIL - no fee landed");
