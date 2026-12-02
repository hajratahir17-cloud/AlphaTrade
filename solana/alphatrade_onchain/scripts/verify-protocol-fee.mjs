// Fires a real SOL_TO_GOLD swap and confirms the treasury PDA's balance
// grew by exactly PROTOCOL_FEE_BPS (10bps) of amount_in - proves the new
// explicit protocol-fee cut actually lands as real on-chain revenue.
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
const GOLD_MINT = new PublicKey("3EmbdfNF4wbcQ1hNCvTAKoE2Ni9CRmiMQEbxC3sHcPub".length === 44 ? "3EmbdfNF4wbcQ1hNCvTAKoE2Ni9CRmiMQEbxC3sHcPub" : "3EmbdfNF4wbcQ1hNCvTAKoE2Ni9CRmiMQEbxC3sHcPub");

function disc(name) {
  return createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}

const secretKey = Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf-8")));
const wallet = Keypair.fromSecretKey(secretKey);
const connection = new Connection("https://api.devnet.solana.com", "confirmed");

const [pool] = PublicKey.findProgramAddressSync([Buffer.from("pool")], PROGRAM_ID);
const [treasury] = PublicKey.findProgramAddressSync([Buffer.from("treasury")], PROGRAM_ID);

// Read pool account to get gold_mint + gold_vault (layout: 8 disc + 32 gold_mint + 32 gold_vault + 1 bump + 8 total_swaps)
const poolInfo = await connection.getAccountInfo(pool);
const poolData = poolInfo.data;
const goldMint = new PublicKey(poolData.subarray(8, 40));
const goldVault = new PublicKey(poolData.subarray(40, 72));

const { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } = await import("@solana/spl-token");
const traderGoldAccount = getAssociatedTokenAddressSync(goldMint, wallet.publicKey, false);

const treasuryBefore = await connection.getBalance(treasury);
console.log("Treasury balance before:", treasuryBefore / 1e9, "SOL");

const amountIn = 20_000_000n; // 0.02 SOL
const minAmountOut = 0n; // no slippage guard needed for this verification swap

const data = Buffer.concat([
  disc("swap"),
  Buffer.from([0]), // SwapDirection::SolToGold = 0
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
console.log("Treasury balance after:", treasuryAfter / 1e9, "SOL");

const actualIncrease = treasuryAfter - treasuryBefore;
const expectedProtocolFee = Number(amountIn) * 10 / 10000; // PROTOCOL_FEE_BPS = 10
console.log("Treasury increase (lamports):", actualIncrease, " expected:", expectedProtocolFee);
console.log(Math.abs(actualIncrease - expectedProtocolFee) < 1 ? "PASS - protocol fee landed exactly as expected" : "FAIL - mismatch");
