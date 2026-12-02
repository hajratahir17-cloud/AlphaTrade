use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, Transfer},
};

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct InitializePool<'info> {
    // Gated the same way withdraw_treasury is: only whoever called
    // initialize_config first can stand up the pool. There is exactly one
    // pool for the whole program, so this can only ever succeed once.
    #[account(
        seeds = [CONFIG_SEED],
        bump,
        has_one = authority @ AlphaTradeError::Unauthorized
    )]
    pub config: Account<'info, Config>,

    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + Pool::INIT_SPACE,
        seeds = [POOL_SEED],
        bump
    )]
    pub pool: Account<'info, Pool>,

    pub gold_mint: Account<'info, Mint>,

    // The pool's own token account for the gold side of the pair - owned
    // by the `pool` PDA, not by any wallet, the same way the Pool account
    // itself owns the SOL side directly as lamports.
    #[account(
        init,
        payer = authority,
        associated_token::mint = gold_mint,
        associated_token::authority = pool,
    )]
    pub gold_vault: Account<'info, TokenAccount>,

    // Where the admin's initial xGOLD liquidity is pulled from.
    #[account(mut)]
    pub authority_gold_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_pool(
    ctx: Context<InitializePool>,
    initial_sol_lamports: u64,
    initial_gold_amount: u64,
) -> Result<()> {
    // Seed the SOL side - a plain transfer into the pool PDA, same as a
    // user paying into the treasury in upgrade_subscription.rs.
    let cpi_accounts = anchor_lang::system_program::Transfer {
        from: ctx.accounts.authority.to_account_info(),
        to: ctx.accounts.pool.to_account_info(),
    };
    let cpi_ctx = CpiContext::new(anchor_lang::system_program::ID, cpi_accounts);
    anchor_lang::system_program::transfer(cpi_ctx, initial_sol_lamports)?;

    // Seed the gold side - moves real tokens out of the admin's own
    // account into the pool-owned vault.
    let transfer_accounts = Transfer {
        from: ctx.accounts.authority_gold_account.to_account_info(),
        to: ctx.accounts.gold_vault.to_account_info(),
        authority: ctx.accounts.authority.to_account_info(),
    };
    let transfer_ctx = CpiContext::new(token::ID, transfer_accounts);
    token::transfer(transfer_ctx, initial_gold_amount)?;

    let pool = &mut ctx.accounts.pool;
    pool.gold_mint = ctx.accounts.gold_mint.key();
    pool.gold_vault = ctx.accounts.gold_vault.key();
    pool.bump = ctx.bumps.pool;
    pool.total_swaps = 0;

    Ok(())
}
