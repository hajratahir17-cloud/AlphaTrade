use anchor_lang::prelude::*;

use crate::state::{SubscriptionTier, SwapDirection, TradeAction};

// Anchor events: each emit!() call below writes one of these structs into
// the transaction's logs. They cost no extra account/rent - a listener
// (the backend, a future indexer, a block explorer) can subscribe to
// these directly instead of polling or re-parsing raw instruction data.

#[event]
pub struct TradeRecordedEvent {
    pub trader: Pubkey,
    pub action: TradeAction,
    pub usd_amount: u64,
    pub price: u64,
    pub gold_units: u64,
    pub trade_index: u64,
    pub timestamp: i64,
}

#[event]
pub struct SubscriptionUpgradedEvent {
    pub wallet: Pubkey,
    pub tier: SubscriptionTier,
    pub expires_at: i64,
}

#[event]
pub struct SwapExecutedEvent {
    pub trader: Pubkey,
    pub direction: SwapDirection,
    pub amount_in: u64,
    pub amount_out: u64,
    pub protocol_fee: u64,
    pub timestamp: i64,
}

#[event]
pub struct LiquidityAddedEvent {
    pub authority: Pubkey,
    pub sol_amount: u64,
    pub gold_amount: u64,
}

#[event]
pub struct LiquidityRemovedEvent {
    pub authority: Pubkey,
    pub sol_amount: u64,
    pub gold_amount: u64,
}

#[event]
pub struct TreasuryWithdrawnEvent {
    pub authority: Pubkey,
    pub destination: Pubkey,
    pub amount: u64,
}
