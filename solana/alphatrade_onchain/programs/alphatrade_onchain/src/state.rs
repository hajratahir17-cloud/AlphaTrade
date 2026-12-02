use anchor_lang::prelude::*;

// Solana accounts cannot store floating-point numbers (f32/f64) safely -
// different validators could round them differently and disagree on the
// program's state. So every money value here is stored as a whole-number
// integer in its smallest unit, the same way real financial systems store
// cents instead of dollars:
//   usd_amount, price  -> US cents            ($4,195.87 is stored as 419587)
//   gold_units         -> micro-units (1e6)    (0.0423 units is stored as 42300)
// The backend/frontend convert back to normal decimal numbers for display.

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum TradeAction {
    Buy,
    Sell,
}

// One TraderCounter account exists per wallet that has ever traded. Its
// only job is to hand out the next trade_index (0, 1, 2, ...) so every
// TradeRecord below gets its own unique, predictable on-chain address.
#[account]
#[derive(InitSpace)]
pub struct TraderCounter {
    pub trader: Pubkey,
    pub trade_count: u64,
}

// One TradeRecord account is created per trade, and is never modified
// again after creation - this immutability (nothing can edit or delete it
// once written) is what makes it a genuine audit trail, not just another
// database row.
#[account]
#[derive(InitSpace)]
pub struct TradeRecord {
    pub trader: Pubkey,
    pub action: TradeAction,
    pub usd_amount: u64,
    pub price: u64,
    pub gold_units: u64,
    pub timestamp: i64,
    pub trade_index: u64,
}

// Free only ever exists as the zero-value default on an account that has
// never paid - it is never a purchasable tier. There is no free plan:
// Basic (predictions only), Pro (+ sentiment analysis), and Premium (+
// automated trading, the superset of all three) are the only purchasable
// tiers upgrade_subscription will accept. Premium is appended rather than
// inserted, so existing on-chain Free=0/Basic=1/Pro=2 byte values for
// already-created Subscription accounts stay valid with no migration.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum SubscriptionTier {
    Free,
    Basic,
    Pro,
    Premium,
}

// One Subscription account per wallet, updated (not recreated) each time
// they pay for Pro - unlike TradeRecord, this one is meant to change over
// time as the tier/expiry gets renewed.
#[account]
#[derive(InitSpace)]
pub struct Subscription {
    pub wallet: Pubkey,
    pub tier: SubscriptionTier,
    pub expires_at: i64,
}

// A single Config account exists for the whole program (there is only one
// PDA for this seed, not one per wallet). It records who is allowed to
// withdraw collected subscription payments from the treasury. Whoever
// calls initialize_config FIRST, right after deploying the program,
// permanently becomes that authority - the instruction can only ever
// succeed once, since `init` fails if the account already exists.
#[account]
#[derive(InitSpace)]
pub struct Config {
    pub authority: Pubkey,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug)]
pub enum SwapDirection {
    SolToGold,
    GoldToSol,
}

// A single Pool PDA for the whole program (one SOL/xGOLD pair, same as the
// one-Config/one-treasury pattern above). It doubles as its own SOL vault -
// the same "PDA holds lamports directly" trick as `treasury` in
// upgrade_subscription.rs - while `gold_vault` is a separate SPL token
// account it owns, since token balances can never live inside an Anchor
// data account the way lamports can.
#[account]
#[derive(InitSpace)]
pub struct Pool {
    pub gold_mint: Pubkey,
    pub gold_vault: Pubkey,
    pub bump: u8,
    pub total_swaps: u64,
}
