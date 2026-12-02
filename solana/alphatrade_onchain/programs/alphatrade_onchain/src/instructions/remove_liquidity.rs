use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct RemoveLiquidity<'info> {
    #[account(
        seeds = [CONFIG_SEED],
        bump,
        has_one = authority @ AlphaTradeError::Unauthorized
    )]
    pub config: Account<'info, Config>,

    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
        has_one = gold_vault
    )]
    pub pool: Account<'info, Pool>,

    #[account(mut)]
    pub gold_vault: Account<'info, TokenAccount>,

    // Normally the admin's own wallet, left as a separate parameter the
    // same way withdraw_treasury.rs lets the destination differ from the
    // authority that's authorizing the withdrawal.
    #[account(mut)]
    /// CHECK: plain lamport destination, same reasoning as withdraw_treasury.rs.
    pub sol_destination: UncheckedAccount<'info>,

    #[account(mut)]
    pub gold_destination: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn handle_remove_liquidity(ctx: Context<RemoveLiquidity>, sol_amount: u64, gold_amount: u64) -> Result<()> {
    // The gold CPI must run BEFORE the direct SOL lamport mutation below,
    // not after - `pool` is used as the CPI's signing authority here, and
    // directly rewriting an account's lamports and then still handing
    // that same account into a CPI within the same instruction trips
    // Solana's lamport-conservation check at the CPI boundary ("sum of
    // account balances before and after instruction do not match").
    // Running the CPI first, with the direct mutation strictly after,
    // avoids the conflict entirely.
    if gold_amount > 0 {
        let pool_bump = ctx.accounts.pool.bump;
        let signer_seeds: &[&[u8]] = &[POOL_SEED, &[pool_bump]];
        let signer_seeds_outer = [signer_seeds];

        let transfer_accounts = Transfer {
            from: ctx.accounts.gold_vault.to_account_info(),
            to: ctx.accounts.gold_destination.to_account_info(),
            authority: ctx.accounts.pool.to_account_info(),
        };
        let transfer_ctx = CpiContext::new_with_signer(token::ID, transfer_accounts, &signer_seeds_outer);
        token::transfer(transfer_ctx, gold_amount)?;
    }

    if sol_amount > 0 {
        // Direct lamport manipulation, not a System Program CPI - the
        // pool account is owned by our own program (it holds custom
        // data), so only a direct debit works here, the same reasoning
        // as the SOL payout half of swap.rs's GoldToSol branch.
        **ctx.accounts.pool.to_account_info().try_borrow_mut_lamports()? -= sol_amount;
        **ctx.accounts.sol_destination.to_account_info().try_borrow_mut_lamports()? += sol_amount;
    }

    emit!(crate::events::LiquidityRemovedEvent {
        authority: ctx.accounts.authority.key(),
        sol_amount,
        gold_amount,
    });

    Ok(())
}
