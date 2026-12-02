use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct AddLiquidity<'info> {
    // Same admin gate as withdraw_treasury - only whoever called
    // initialize_config first can top up the pool.
    #[account(
        seeds = [CONFIG_SEED],
        bump,
        has_one = authority @ AlphaTradeError::Unauthorized
    )]
    pub config: Account<'info, Config>,

    #[account(mut)]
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

    #[account(mut)]
    pub authority_gold_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

// Either leg can be zero - e.g. topping up only the SOL side without
// touching xGOLD at all - so both transfers are skipped when their
// amount is zero rather than attempting a no-op CPI.
pub fn handle_add_liquidity(ctx: Context<AddLiquidity>, sol_amount: u64, gold_amount: u64) -> Result<()> {
    if sol_amount > 0 {
        let cpi_accounts = anchor_lang::system_program::Transfer {
            from: ctx.accounts.authority.to_account_info(),
            to: ctx.accounts.pool.to_account_info(),
        };
        let cpi_ctx = CpiContext::new(anchor_lang::system_program::ID, cpi_accounts);
        anchor_lang::system_program::transfer(cpi_ctx, sol_amount)?;
    }

    if gold_amount > 0 {
        let transfer_accounts = Transfer {
            from: ctx.accounts.authority_gold_account.to_account_info(),
            to: ctx.accounts.gold_vault.to_account_info(),
            authority: ctx.accounts.authority.to_account_info(),
        };
        let transfer_ctx = CpiContext::new(token::ID, transfer_accounts);
        token::transfer(transfer_ctx, gold_amount)?;
    }

    emit!(crate::events::LiquidityAddedEvent {
        authority: ctx.accounts.authority.key(),
        sol_amount,
        gold_amount,
    });

    Ok(())
}
