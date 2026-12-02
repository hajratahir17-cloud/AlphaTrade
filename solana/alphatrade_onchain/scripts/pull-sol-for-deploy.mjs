// Quick one-off: pull some SOL back out of the pool (SOL-only leg, which
// already works fine even on the currently-deployed program) to fund the
// upgrade deploy buffer, since the devnet faucet is rate-limited right now.
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");
const GOLD_MINT = new PublicKey("5vWyygi5XWyztkjwmbkZ1KpRVso1h31vpL8tEzT3TswK");
const KEYPAIR_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "alphatrade-devnet.json");
const PULL_LAMPORTS = BigInt(process.argv[2] ?? "1500000000"); // 1.5 SOL default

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

const data = Buffer.concat([anchorDiscriminator("remove_liquidity"), u64LeBuffer(PULL_LAMPORTS), u64LeBuffer(0n)]);
const ix = new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: configPda, isSigner: false, isWritable: false },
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
const sig = await sendAndConfirmTransaction(connection, tx, [admin]);
console.log("Pulled", Number(PULL_LAMPORTS) / 1e9, "SOL back from the pool.");
console.log("Signature:", sig);
console.log("New admin balance:", (await connection.getBalance(admin.publicKey)) / 1e9, "SOL");
