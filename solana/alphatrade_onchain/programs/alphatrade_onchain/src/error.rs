use anchor_lang::prelude::*;

#[error_code]
pub enum AlphaTradeError {
    #[msg("Trade counter overflowed - this trader has recorded more trades than a u64 can count, which should never realistically happen.")]
    TradeCounterOverflow,
    #[msg("Only the program's configured admin authority can withdraw from the treasury.")]
    Unauthorized,
    #[msg("Swap output fell below the caller's min_amount_out - the price moved too much before this transaction landed.")]
    SlippageExceeded,
    #[msg("The pool has no liquidity in one or both reserves, so no swap price can be computed.")]
    EmptyReserves,
    #[msg("Swap math overflowed - the input amount is too large relative to the pool's current reserves.")]
    SwapMathOverflow,
    #[msg("Free is not a purchasable tier - choose Basic, Pro, or Premium.")]
    InvalidSubscriptionTier,
}
