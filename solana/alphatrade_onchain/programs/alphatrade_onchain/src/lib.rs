pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use events::*;
pub use instructions::*;
pub use state::*;

declare_id!("FCDefxnmkGwTREg2FzRLHybDi5TavpLoh41otvoNx8HU");

#[program]
pub mod alphatrade_onchain {
    use super::*;

    /// Writes one permanent, user-signed record of a manual trade.
    /// The actual trade (live price lookup, paper-portfolio accounting)
    /// already happened off-chain in the backend before this is called -
    /// this instruction's only job is creating an immutable, on-chain
    /// proof that the trader themselves authorized that exact trade.
    pub fn record_trade(
        ctx: Context<RecordTrade>,
        action: TradeAction,
        usd_amount: u64,
        price: u64,
        gold_units: u64,
    ) -> Result<()> {
        crate::instructions::record_trade::handle_record_trade(ctx, action, usd_amount, price, gold_units)
    }

    /// Charges the caller's own wallet real devnet SOL for the requested
    /// tier (Basic, Pro, or Premium - Free is rejected, there is no free
    /// plan) and, only if that payment succeeds, upgrades them for 30 days.
    pub fn upgrade_subscription(ctx: Context<UpgradeSubscription>, tier: SubscriptionTier) -> Result<()> {
        crate::instructions::upgrade_subscription::handle_upgrade_subscription(ctx, tier)
    }

    /// One-time setup: must be called once, right after deploying, from
    /// your own wallet - whoever calls this first becomes the permanent
    /// admin authority allowed to withdraw treasury funds.
    pub fn initialize_config(ctx: Context<InitializeConfig>) -> Result<()> {
        crate::instructions::initialize_config::handle_initialize_config(ctx)
    }

    /// Admin-only: moves `amount` lamports out of the subscription
    /// treasury to `destination`. Fails for anyone who isn't the
    /// configured admin authority.
    pub fn withdraw_treasury(ctx: Context<WithdrawTreasury>, amount: u64) -> Result<()> {
        crate::instructions::withdraw_treasury::handle_withdraw_treasury(ctx, amount)
    }

    /// Admin-only, one-time: stands up the single SOL/xGOLD pool, seeded
    /// with the admin's own devnet SOL and xGOLD.
    pub fn initialize_pool(
        ctx: Context<InitializePool>,
        initial_sol_lamports: u64,
        initial_gold_amount: u64,
    ) -> Result<()> {
        crate::instructions::initialize_pool::handle_initialize_pool(ctx, initial_sol_lamports, initial_gold_amount)
    }

    /// Swaps `amount_in` of one side of the pool for the other, using a
    /// constant-product price with a 0.3% fee. Reverts entirely if the
    /// resulting output would be less than `min_amount_out`.
    pub fn swap(
        ctx: Context<Swap>,
        direction: SwapDirection,
        amount_in: u64,
        min_amount_out: u64,
    ) -> Result<()> {
        crate::instructions::swap::handle_swap(ctx, direction, amount_in, min_amount_out)
    }

    /// Admin-only: tops up the pool's reserves on either or both sides,
    /// paid from the admin's own wallet. Can be called any time after
    /// initialize_pool, as many times as needed.
    pub fn add_liquidity(ctx: Context<AddLiquidity>, sol_amount: u64, gold_amount: u64) -> Result<()> {
        crate::instructions::add_liquidity::handle_add_liquidity(ctx, sol_amount, gold_amount)
    }

    /// Admin-only: pulls liquidity back out of the pool on either or both
    /// sides. The counterpart to add_liquidity - neither instruction is
    /// one-time, unlike initialize_pool itself.
    pub fn remove_liquidity(ctx: Context<RemoveLiquidity>, sol_amount: u64, gold_amount: u64) -> Result<()> {
        crate::instructions::remove_liquidity::handle_remove_liquidity(ctx, sol_amount, gold_amount)
    }
}
