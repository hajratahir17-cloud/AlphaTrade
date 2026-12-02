use anchor_lang::prelude::*;

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct UpgradeSubscription<'info> {
    // The wallet upgrading must sign AND pay themselves - this is a real
    // payment, not just a record, so there is no backend-signs alternative
    // here the way there was for record_trade.
    #[account(mut)]
    pub wallet: Signer<'info>,

    // Created on a wallet's first-ever upgrade, then just updated (tier +
    // expires_at overwritten) on every renewal after that - unlike trade
    // records, a subscription is meant to change over time.
    #[account(
        init_if_needed,
        payer = wallet,
        space = 8 + Subscription::INIT_SPACE,
        seeds = [SUBSCRIPTION_SEED, wallet.key().as_ref()],
        bump
    )]
    pub subscription: Account<'info, Subscription>,

    // A single program-owned address that collects every subscription
    // payment. It holds lamports (SOL) but no custom data, so there is
    // nothing to deserialize - UncheckedAccount is the correct, safe type
    // for "just a place to send money," and Anchor forces the /// CHECK
    // comment below precisely to make sure that was a deliberate choice,
    // not a forgotten validation.
    #[account(
        mut,
        seeds = [TREASURY_SEED],
        bump
    )]
    /// CHECK: this PDA only ever receives lamports via the System Program
    /// transfer below - it has no account data, so no deserialization or
    /// extra validation is needed.
    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handle_upgrade_subscription(ctx: Context<UpgradeSubscription>, tier: SubscriptionTier) -> Result<()> {
    let price_lamports = match tier {
        SubscriptionTier::Basic => BASIC_TIER_PRICE_LAMPORTS,
        SubscriptionTier::Pro => PRO_TIER_PRICE_LAMPORTS,
        SubscriptionTier::Premium => PREMIUM_TIER_PRICE_LAMPORTS,
        SubscriptionTier::Free => return err!(AlphaTradeError::InvalidSubscriptionTier),
    };

    // Move the required payment from the user's own wallet to the
    // treasury. If they don't have enough devnet SOL, this transfer fails
    // and the ENTIRE instruction reverts automatically (Solana transactions
    // are all-or-nothing) - so there is no way to end up with a "free"
    // upgrade from a failed/partial payment.
    let cpi_accounts = anchor_lang::system_program::Transfer {
        from: ctx.accounts.wallet.to_account_info(),
        to: ctx.accounts.treasury.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(anchor_lang::system_program::ID, cpi_accounts);
    anchor_lang::system_program::transfer(cpi_ctx, price_lamports)?;

    let subscription = &mut ctx.accounts.subscription;
    subscription.wallet = ctx.accounts.wallet.key();
    subscription.tier = tier;
    subscription.expires_at = Clock::get()?.unix_timestamp + SUBSCRIPTION_DURATION_SECONDS;

    emit!(crate::events::SubscriptionUpgradedEvent {
        wallet: subscription.wallet,
        tier: subscription.tier,
        expires_at: subscription.expires_at,
    });

    Ok(())
}
