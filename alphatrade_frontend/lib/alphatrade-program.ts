// Thin client for the real AlphaTrade Solana program (deployed on devnet).
// Uses plain @solana/web3.js rather than the full @coral-xyz/anchor SDK -
// these are the only two instructions the frontend ever calls, so building
// the raw instruction bytes directly keeps the bundle smaller and avoids
// an extra dependency for something this small.
import {
  Connection,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js"
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token"

export const PROGRAM_ID = new PublicKey("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU")

// Minted once by setup-pool.mjs - see solana/alphatrade_onchain/scripts.
export const GOLD_MINT = new PublicKey("5vWyygi5XWyztkjwmbkZ1KpRVso1h31vpL8tEzT3TswK")
export const GOLD_DECIMALS = 6

// Anchor identifies each instruction by the first 8 bytes of
// sha256("global:<instruction_name>") - the browser has no built-in Node
// crypto module, so rather than pull in a hashing library just for this,
// these two fixed values were precomputed once (they never change unless
// the instruction is literally renamed in the Rust program).
const RECORD_TRADE_DISCRIMINATOR = Uint8Array.from([83, 201, 2, 171, 223, 122, 186, 127])
const UPGRADE_SUBSCRIPTION_DISCRIMINATOR = Uint8Array.from([85, 239, 125, 235, 199, 230, 166, 246])
// Precomputed the same way as the two above - sha256("global:swap")[..8].
const SWAP_DISCRIMINATOR = Uint8Array.from([248, 198, 158, 145, 225, 117, 135, 200])

const TRADER_COUNTER_SEED = new TextEncoder().encode("trader_counter")
const TRADE_SEED = new TextEncoder().encode("trade")
const SUBSCRIPTION_SEED = new TextEncoder().encode("subscription")
const TREASURY_SEED = new TextEncoder().encode("treasury")
const POOL_SEED = new TextEncoder().encode("pool")

export type SwapDirection = "SOL_TO_GOLD" | "GOLD_TO_SOL"

export const SWAP_FEE_BPS = 30
const FEE_DENOMINATOR = 10_000n

// There is no free plan. Three tiers, each a strict superset of the one
// below it: Basic (predictions only), Pro (+ sentiment analysis), Premium
// (+ automated trading). Priced via a Good-Better-Best value-metric
// methodology (verified via an independent pricing-strategy consensus
// check, not picked arbitrarily) - automated trading is priced highest
// because it replaces an active decision the user would otherwise make
// themselves. All three prices must match constants.rs exactly.
export const BASIC_TIER_PRICE_LAMPORTS = 120_000_000 // 0.12 SOL, symbolic for $19/mo
export const PRO_TIER_PRICE_LAMPORTS = 300_000_000 // 0.3 SOL, symbolic for $49/mo
export const PREMIUM_TIER_PRICE_LAMPORTS = 600_000_000 // 0.6 SOL, symbolic for $99/mo

export type SubscriptionTier = "BASIC" | "PRO" | "PREMIUM"

export type TradeAction = "BUY" | "SELL"

// Node's Buffer is not a real browser API - Next.js only ships a partial
// polyfill for it, which turned out to be missing writeBigUInt64LE /
// readBigUInt64LE (a newer, less common Node method). DataView is a native
// browser API with no polyfill involved at all, so these two helpers can
// never break the same way regardless of what Buffer shim is in use.
function u64ToLeBytes(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, value, true)
  return bytes
}

function u64FromLeBytes(data: Uint8Array, offset: number): bigint {
  const view = new DataView(data.buffer, data.byteOffset + offset, 8)
  return view.getBigUint64(0, true)
}

function traderCounterPda(trader: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([TRADER_COUNTER_SEED, trader.toBytes()], PROGRAM_ID)[0]
}

function tradeRecordPda(trader: PublicKey, tradeIndex: bigint): PublicKey {
  return PublicKey.findProgramAddressSync(
    [TRADE_SEED, trader.toBytes(), u64ToLeBytes(tradeIndex)],
    PROGRAM_ID
  )[0]
}

function subscriptionPda(wallet: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync([SUBSCRIPTION_SEED, wallet.toBytes()], PROGRAM_ID)[0]
}

function treasuryPda(): PublicKey {
  return PublicKey.findProgramAddressSync([TREASURY_SEED], PROGRAM_ID)[0]
}

export function poolPda(): PublicKey {
  return PublicKey.findProgramAddressSync([POOL_SEED], PROGRAM_ID)[0]
}

// The pool's own xGOLD holding account - an associated token account
// owned by the pool PDA rather than any wallet (allowOwnerOffCurve=true
// since a PDA never sits on the ed25519 curve a normal wallet key does).
export function goldVaultAddress(): PublicKey {
  return getAssociatedTokenAddressSync(GOLD_MINT, poolPda(), true)
}

function encodeSwapDirection(direction: SwapDirection): number {
  // Must match the Rust enum's declared order: SolToGold = 0, GoldToSol = 1.
  return direction === "SOL_TO_GOLD" ? 0 : 1
}

export interface PoolReserves {
  solReserveLamports: bigint
  goldReserveRaw: bigint
}

// Reads the two numbers the constant-product formula actually needs -
// the pool PDA's own lamport balance (minus the rent it needs just to
// exist) and the gold vault's token balance. Nothing here is a model or
// an estimate; both are read live from devnet.
export async function getPoolReserves(connection: Connection): Promise<PoolReserves> {
  const pool = poolPda()
  const vault = goldVaultAddress()

  const [poolInfo, vaultInfo, rentExemptMinimum] = await Promise.all([
    connection.getAccountInfo(pool),
    connection.getAccountInfo(vault),
    connection.getMinimumBalanceForRentExemption(8 + 32 + 32 + 1 + 8), // Pool::INIT_SPACE
  ])

  if (!poolInfo || !vaultInfo) {
    throw new Error("Pool has not been initialized on-chain yet.")
  }

  // SPL token account layout: amount is a u64 at byte offset 64
  // (32-byte mint + 32-byte owner, then the 8-byte amount).
  const goldReserveRaw = u64FromLeBytes(vaultInfo.data, 64)
  const solReserveLamports = BigInt(Math.max(0, poolInfo.lamports - rentExemptMinimum))

  return { solReserveLamports, goldReserveRaw }
}

// Same constant-product-with-fee math as the Rust program's quote_amount_out,
// so the frontend can show a live quote before the user signs anything.
export function quoteSwapAmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint): bigint {
  if (reserveIn <= 0n || reserveOut <= 0n) return 0n
  const amountInAfterFee = (amountIn * (FEE_DENOMINATOR - BigInt(SWAP_FEE_BPS))) / FEE_DENOMINATOR
  const numerator = amountInAfterFee * reserveOut
  const denominator = reserveIn + amountInAfterFee
  return denominator === 0n ? 0n : numerator / denominator
}

/**
 * Builds the on-chain swap transaction. `minAmountOut` should be the
 * live quote minus whatever slippage tolerance the UI is using - the
 * instruction reverts entirely if the pool can't deliver at least that
 * much by the time this transaction lands.
 */
export function buildSwapInstruction(
  trader: PublicKey,
  direction: SwapDirection,
  amountIn: bigint,
  minAmountOut: bigint
): TransactionInstruction {
  const pool = poolPda()
  const vault = goldVaultAddress()
  const traderGoldAccount = getAssociatedTokenAddressSync(GOLD_MINT, trader, false)

  const dataBytes = new Uint8Array(8 + 1 + 8 + 8)
  dataBytes.set(SWAP_DISCRIMINATOR, 0)
  dataBytes.set([encodeSwapDirection(direction)], 8)
  dataBytes.set(u64ToLeBytes(amountIn), 9)
  dataBytes.set(u64ToLeBytes(minAmountOut), 17)
  const data = Buffer.from(dataBytes)

  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: trader, isSigner: true, isWritable: true },
      { pubkey: pool, isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: false, isWritable: true },
      { pubkey: GOLD_MINT, isSigner: false, isWritable: false },
      { pubkey: treasuryPda(), isSigner: false, isWritable: true },
      { pubkey: traderGoldAccount, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  })
}

export async function buildSwapTransaction(
  connection: Connection,
  trader: PublicKey,
  direction: SwapDirection,
  amountIn: bigint,
  minAmountOut: bigint
): Promise<Transaction> {
  const tx = new Transaction().add(buildSwapInstruction(trader, direction, amountIn, minAmountOut))
  tx.feePayer = trader
  const { blockhash } = await connection.getLatestBlockhash()
  tx.recentBlockhash = blockhash
  return tx
}

// Reads the trader's current xGOLD balance - 0n if they've never held any
// (their associated token account doesn't exist yet), which is expected
// for a brand-new wallet, not an error.
export async function getTraderGoldBalance(connection: Connection, trader: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(getAssociatedTokenAddressSync(GOLD_MINT, trader, false))
  if (!info) return 0n
  return u64FromLeBytes(info.data, 64)
}

// The flat sizing rule agreed on for wiring Swap into New Trade: every
// paper trade also fires one real, proportionally-sized swap, scaled by
// a fixed USD-per-SOL rate and capped so a single trade can never try to
// move more than the pool can safely absorb.
export const TRADE_TO_SOL_USD_RATE = 500
export const MAX_SWAP_SOL_LAMPORTS = 1_000_000_000n // 1 SOL cap per trade

export function computeTradeSwapAmount(
  tradeUsd: number,
  direction: SwapDirection,
  poolPriceSolPerGold: number
): bigint {
  const solEquivalentLamports = BigInt(Math.round((tradeUsd / TRADE_TO_SOL_USD_RATE) * 1e9))
  const cappedSolLamports = solEquivalentLamports > MAX_SWAP_SOL_LAMPORTS ? MAX_SWAP_SOL_LAMPORTS : solEquivalentLamports

  if (direction === "SOL_TO_GOLD") return cappedSolLamports

  // SELL: convert that same SOL-equivalent size into xGOLD using the
  // pool's current price, so both directions scale by the same real
  // trade size rather than one of them being a fixed token count.
  const solEquivalent = Number(cappedSolLamports) / 1e9
  const goldAmount = poolPriceSolPerGold > 0 ? solEquivalent / poolPriceSolPerGold : 0
  return BigInt(Math.round(goldAmount * 10 ** GOLD_DECIMALS))
}

// Reads the trader's current trade_count directly from their on-chain
// TraderCounter account, so the client can derive the correct next
// TradeRecord address. A wallet's first-ever trade has no counter account
// yet, which is expected (not an error) - it simply means index 0.
async function nextTradeIndex(connection: Connection, trader: PublicKey): Promise<bigint> {
  const info = await connection.getAccountInfo(traderCounterPda(trader))
  if (!info) return BigInt(0)
  // Layout: 8-byte Anchor discriminator, 32-byte trader pubkey, 8-byte u64 trade_count.
  return u64FromLeBytes(info.data, 8 + 32)
}

function encodeTradeAction(action: TradeAction): number {
  // Must match the Rust enum's declared order exactly: Buy = 0, Sell = 1.
  return action === "BUY" ? 0 : 1
}

/**
 * Builds the on-chain record_trade transaction for a trade that has
 * already been executed off-chain (the backend already has the real
 * price/amounts) - the wallet just needs to sign this to create a
 * permanent, tamper-proof record of it.
 */
export async function buildRecordTradeInstruction(
  connection: Connection,
  trader: PublicKey,
  action: TradeAction,
  usdAmountCents: bigint,
  priceCents: bigint,
  goldUnitsMicro: bigint
): Promise<TransactionInstruction> {
  const tradeIndex = await nextTradeIndex(connection, trader)

  const dataBytes = new Uint8Array(8 + 1 + 8 + 8 + 8)
  dataBytes.set(RECORD_TRADE_DISCRIMINATOR, 0)
  dataBytes.set([encodeTradeAction(action)], 8)
  dataBytes.set(u64ToLeBytes(usdAmountCents), 9)
  dataBytes.set(u64ToLeBytes(priceCents), 17)
  dataBytes.set(u64ToLeBytes(goldUnitsMicro), 25)
  const data = Buffer.from(dataBytes)

  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: trader, isSigner: true, isWritable: true },
      { pubkey: traderCounterPda(trader), isSigner: false, isWritable: true },
      { pubkey: tradeRecordPda(trader, tradeIndex), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  })
}

export async function buildRecordTradeTransaction(
  connection: Connection,
  trader: PublicKey,
  action: TradeAction,
  usdAmountCents: bigint,
  priceCents: bigint,
  goldUnitsMicro: bigint
): Promise<Transaction> {
  const ix = await buildRecordTradeInstruction(connection, trader, action, usdAmountCents, priceCents, goldUnitsMicro)
  const tx = new Transaction().add(ix)
  tx.feePayer = trader
  const { blockhash } = await connection.getLatestBlockhash()
  tx.recentBlockhash = blockhash
  return tx
}

function encodeSubscriptionTier(tier: SubscriptionTier): number {
  // Must match the Rust enum's declared order exactly: Free = 0, Basic = 1, Pro = 2, Premium = 3.
  return tier === "BASIC" ? 1 : tier === "PRO" ? 2 : 3
}

/**
 * Builds the on-chain upgrade_subscription transaction - the wallet pays
 * the requested tier's price (BASIC/PRO/PREMIUM_TIER_PRICE_LAMPORTS) of
 * real devnet SOL directly to the program's treasury and gets that
 * tier's access for 30 days.
 */
export async function buildUpgradeSubscriptionTransaction(
  connection: Connection,
  wallet: PublicKey,
  tier: SubscriptionTier
): Promise<Transaction> {
  const dataBytes = new Uint8Array(8 + 1)
  dataBytes.set(UPGRADE_SUBSCRIPTION_DISCRIMINATOR, 0)
  dataBytes.set([encodeSubscriptionTier(tier)], 8)

  const ix = new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: wallet, isSigner: true, isWritable: true },
      { pubkey: subscriptionPda(wallet), isSigner: false, isWritable: true },
      { pubkey: treasuryPda(), isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from(dataBytes),
  })

  const tx = new Transaction().add(ix)
  tx.feePayer = wallet
  const { blockhash } = await connection.getLatestBlockhash()
  tx.recentBlockhash = blockhash
  return tx
}
