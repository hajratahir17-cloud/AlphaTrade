// Server-only route: mints a small one-time starter balance of xGOLD to
// a wallet that has never held any, the same idea as the paper
// portfolio's $100,000 starting cash. Needed so a brand-new wallet's
// very first New Trade can go through even if the AI's first call
// happens to be SELL - the swap wired into New Trade needs some real
// xGOLD on hand to sell from.
import { NextRequest, NextResponse } from "next/server"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Connection, Keypair, PublicKey } from "@solana/web3.js"
import { getOrCreateAssociatedTokenAccount, mintTo, getAccount, TokenAccountNotFoundError } from "@solana/spl-token"
import { GOLD_MINT, GOLD_DECIMALS } from "@/lib/alphatrade-program"

const STARTER_GOLD_AMOUNT = 10n * 10n ** BigInt(GOLD_DECIMALS) // 10 xGOLD
// Same keypair the setup scripts under solana/alphatrade_onchain/scripts
// use - it's the xGOLD mint authority, so only it can run this.
const ADMIN_KEYPAIR_PATH = join(process.cwd(), "..", "solana", "alphatrade-devnet.json")

export async function POST(req: NextRequest) {
  const { wallet } = await req.json()
  if (!wallet) {
    return NextResponse.json({ error: "Missing wallet" }, { status: 400 })
  }

  let trader: PublicKey
  try {
    trader = new PublicKey(wallet)
  } catch {
    return NextResponse.json({ error: "Invalid wallet address" }, { status: 400 })
  }

  const connection = new Connection("https://api.devnet.solana.com", "confirmed")
  const secretKey = Uint8Array.from(JSON.parse(readFileSync(ADMIN_KEYPAIR_PATH, "utf-8")))
  const admin = Keypair.fromSecretKey(secretKey)

  const traderGoldAccount = await getOrCreateAssociatedTokenAccount(connection, admin, GOLD_MINT, trader)

  // Only grant once per wallet - if they already have any balance at
  // all (from this grant or from swapping themselves), do nothing.
  try {
    const existing = await getAccount(connection, traderGoldAccount.address)
    if (existing.amount > 0n) {
      return NextResponse.json({ granted: false, balance: existing.amount.toString() })
    }
  } catch (e) {
    if (!(e instanceof TokenAccountNotFoundError)) throw e
  }

  const signature = await mintTo(connection, admin, GOLD_MINT, traderGoldAccount.address, admin, STARTER_GOLD_AMOUNT)

  return NextResponse.json({
    granted: true,
    amount: STARTER_GOLD_AMOUNT.toString(),
    signature,
  })
}
