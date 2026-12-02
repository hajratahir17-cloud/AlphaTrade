use anchor_lang::prelude::*;

// Seeds are how Solana derives a predictable on-chain address (a "PDA" -
// Program Derived Address) from a few known ingredients instead of a
// random keypair. Same seeds + same program = always the same address,
// so anyone (including our own backend) can always find a given
// trader's counter/records/subscription without needing to store the
// address anywhere separately.
#[constant]
pub const TRADER_COUNTER_SEED: &[u8] = b"trader_counter";

#[constant]
pub const TRADE_SEED: &[u8] = b"trade";

#[constant]
pub const SUBSCRIPTION_SEED: &[u8] = b"subscription";

#[constant]
pub const TREASURY_SEED: &[u8] = b"treasury";

#[constant]
pub const CONFIG_SEED: &[u8] = b"config";

// Symbolic devnet prices - fake SOL, not a real currency conversion of
// the real $19/$49/$99-per-month prices shown on the pricing page. 1 SOL
// = 1,000,000,000 lamports (the smallest unit, like cents to a dollar).
// There is no free plan. Three tiers, each strictly a superset of the one
// below it, priced via a Good-Better-Best value-metric methodology
// (verified via an independent pricing-strategy consensus check, not
// picked arbitrarily): the value metric is how much manual work each
// tier removes from the user (Basic = charting/forecasting, Pro = adds
// news/social sentiment synthesis, Premium = adds AI trade execution
// itself) - automated trading is priced highest because it replaces an
// active decision the user would otherwise make themselves. Tier
// spacing follows the standard GBB 2-3x multiple between tiers:
// $19 -> $49 is 2.6x, $49 -> $99 is ~2x.
//   Basic:   $19/mo  -> predictions only, no sentiment, no auto-trade
//   Pro:     $49/mo  -> Basic + sentiment analysis
//   Premium: $99/mo  -> Pro + automated trading
#[constant]
pub const BASIC_TIER_PRICE_LAMPORTS: u64 = 120_000_000; // 0.12 SOL, symbolic for $19/mo

#[constant]
pub const PRO_TIER_PRICE_LAMPORTS: u64 = 300_000_000; // 0.3 SOL, symbolic for $49/mo

#[constant]
pub const PREMIUM_TIER_PRICE_LAMPORTS: u64 = 600_000_000; // 0.6 SOL, symbolic for $99/mo

#[constant]
pub const SUBSCRIPTION_DURATION_SECONDS: i64 = 30 * 24 * 60 * 60; // 30 days, both tiers

#[constant]
pub const POOL_SEED: &[u8] = b"pool";

// Same 0.3% taken by every Uniswap-style constant-product pool, expressed
// as basis points out of FEE_DENOMINATOR so the swap math stays in
// integers (no floating point - see the note in state.rs). This is the
// pool/LP fee baked into quote_amount_out's constant-product curve -
// unchanged by the protocol fee below, so every existing quote (on-chain
// and the frontend's quoteSwapAmountOut) stays correct with no changes.
#[constant]
pub const SWAP_FEE_BPS: u64 = 30;

// An explicit, separate platform-revenue cut, paid in SOL on top of the
// pool fee above (not carved out of it) - this is the business's actual
// profit on every real swap (which every manual-trade "New Trade" click
// fires - see alphatrade-program.ts's buildSwapTransaction), as opposed
// to SWAP_FEE_BPS which only ever benefits the pool's liquidity
// providers. Sent straight to the TREASURY_SEED PDA, same destination
// subscription payments already use.
#[constant]
pub const PROTOCOL_FEE_BPS: u64 = 10;

#[constant]
pub const FEE_DENOMINATOR: u64 = 10_000;
