use anchor_lang::prelude::*;

use crate::{constants::*, state::*, error::AlphaTradeError};

#[derive(Accounts)]
pub struct WithdrawTreasury<'info> {
    // has_one = authority checks that config.authority == authority.key()
    // below - so this whole instruction fails for anyone except whoever
    // called initialize_config first.
    #[account(
        seeds = [CONFIG_SEED],
        bump,
        has_one = authority @ AlphaTradeError::Unauthorized
    )]
    pub config: Account<'info, Config>,

    pub authority: Signer<'info>,

    // The treasury is never "owned" by our program in the normal sense -
    // it only ever receives plain lamport transfers (see
    // upgrade_subscription.rs), so it stays owned by the System Program.
    // That's fine: our program can still authorize moving money OUT of it,
    // because it can prove (via these exact seeds) that it controls this
    // specific address - see the signer_seeds usage below.
    #[account(
        mut,
        seeds = [TREASURY_SEED],
        bump
    )]
    /// CHECK: lamport-only PDA, same reasoning as in upgrade_subscription.rs.
    pub treasury: UncheckedAccount<'info>,

    // Where the withdrawn SOL actually goes - normally the admin's own
    // wallet, but left as a separate parameter in case you ever want to
    // withdraw straight to a different wallet (e.g. a dedicated savings
    // address) without changing who the admin is.
    #[account(mut)]
    /// CHECK: plain destination for a lamport transfer - no data is read from it.
    pub destination: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handle_withdraw_treasury(ctx: Context<WithdrawTreasury>, amount: u64) -> Result<()> {
    // This is the "proof" mentioned above: signer_seeds lets our program
    // authorize a transfer FROM the treasury PDA without needing a private
    // key for it (PDAs don't have one) - the Solana runtime accepts these
    // exact seeds, re-derives the same address, and treats that as a valid
    // signature for this one instruction only.
    let bump = ctx.bumps.treasury;
    let signer_seeds: &[&[u8]] = &[TREASURY_SEED, &[bump]];

    let cpi_accounts = anchor_lang::system_program::Transfer {
        from: ctx.accounts.treasury.to_account_info(),
        to: ctx.accounts.destination.to_account_info(),
    };
    let signer_seeds_outer = [signer_seeds];
    let cpi_ctx = CpiContext::new_with_signer(
        anchor_lang::system_program::ID,
        cpi_accounts,
        &signer_seeds_outer,
    );
    anchor_lang::system_program::transfer(cpi_ctx, amount)?;

    emit!(crate::events::TreasuryWithdrawnEvent {
        authority: ctx.accounts.authority.key(),
        destination: ctx.accounts.destination.key(),
        amount,
    });

    Ok(())
}
