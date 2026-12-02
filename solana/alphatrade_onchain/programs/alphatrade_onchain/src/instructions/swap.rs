use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, Token, TokenAccount, Transfer},
};

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct Swap<'info> {
    #[account(mut)]
    pub trader: Signer<'info>,

    #[account(
        mut,
        seeds = [POOL_SEED],
        bump = pool.bump,
        has_one = gold_vault
    )]
    pub pool: Account<'info, Pool>,

    #[account(mut)]
    pub gold_vault: Account<'info, TokenAccount>,

    #[account(address = pool.gold_mint)]
    pub gold_mint: Account<'info, Mint>,

    // Same treasury PDA upgrade_subscription.rs pays into - every real
    // swap (fired by every manual "New Trade" click) also pays this an
    // explicit protocol fee on top of the pool fee, see PROTOCOL_FEE_BPS.
    #[account(
        mut,
        seeds = [TREASURY_SEED],
        bump
    )]
    /// CHECK: this PDA only ever receives lamports, same as in
    /// upgrade_subscription.rs - no account data to validate.
    pub treasury: UncheckedAccount<'info>,

    // Created on a trader's first-ever swap if they don't already hold an
    // xGOLD account, same init_if_needed convenience used elsewhere in
    // this program for first-touch accounts.
    #[account(
        init_if_needed,
        payer = trader,
        associated_token::mint = gold_mint,
        associated_token::authority = trader,
    )]
    pub trader_gold_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

// The pool PDA holds its SOL reserve directly as lamports, but part of
// that balance is rent the account needs just to stay alive - that part
// was never "liquidity" and must be excluded from the swap formula, or
// every quote would be slightly wrong.
fn sol_reserve(pool_account: &AccountInfo) -> Result<u64> {
    let rent_exempt_minimum = Rent::get()?.minimum_balance(pool_account.data_len());
    Ok(pool_account.lamports().saturating_sub(rent_exempt_minimum))
}

// x*y=k with a 0.3% fee taken out of the input side, same shape as any
// Uniswap-v2-style pool. All math runs in u128 so a large trade against a
// large pool can never silently wrap around a u64.
fn quote_amount_out(amount_in: u64, reserve_in: u64, reserve_out: u64) -> Result<u64> {
    if reserve_in == 0 || reserve_out == 0 {
        return err!(AlphaTradeError::EmptyReserves);
    }
    let amount_in_after_fee = (amount_in as u128)
        .checked_mul((FEE_DENOMINATOR - SWAP_FEE_BPS) as u128)
        .ok_or(AlphaTradeError::SwapMathOverflow)?
        .checked_div(FEE_DENOMINATOR as u128)
        .ok_or(AlphaTradeError::SwapMathOverflow)?;

    let numerator = amount_in_after_fee
        .checked_mul(reserve_out as u128)
        .ok_or(AlphaTradeError::SwapMathOverflow)?;
    let denominator = (reserve_in as u128)
        .checked_add(amount_in_after_fee)
        .ok_or(AlphaTradeError::SwapMathOverflow)?;

    let amount_out = numerator
        .checked_div(denominator)
        .ok_or(AlphaTradeError::SwapMathOverflow)?;

    u64::try_from(amount_out).map_err(|_| AlphaTradeError::SwapMathOverflow.into())
}

// The explicit protocol-revenue cut (see PROTOCOL_FEE_BPS) - always taken
// in SOL, so it's computed off whichever side of the trade is SOL:
// amount_in for a SOL_TO_GOLD buy, amount_out for a GOLD_TO_SOL sell.
fn protocol_fee_amount(sol_amount: u64) -> Result<u64> {
    let fee = (sol_amount as u128)
        .checked_mul(PROTOCOL_FEE_BPS as u128)
        .ok_or(AlphaTradeError::SwapMathOverflow)?
        .checked_div(FEE_DENOMINATOR as u128)
        .ok_or(AlphaTradeError::SwapMathOverflow)?;
    u64::try_from(fee).map_err(|_| AlphaTradeError::SwapMathOverflow.into())
}

pub fn handle_swap(
    ctx: Context<Swap>,
    direction: SwapDirection,
    amount_in: u64,
    min_amount_out: u64,
) -> Result<()> {
    let current_sol_reserve = sol_reserve(&ctx.accounts.pool.to_account_info())?;
    let current_gold_reserve = ctx.accounts.gold_vault.amount;

    let amount_out = match direction {
        SwapDirection::SolToGold => quote_amount_out(amount_in, current_sol_reserve, current_gold_reserve)?,
        SwapDirection::GoldToSol => quote_amount_out(amount_in, current_gold_reserve, current_sol_reserve)?,
    };

    // On a sell, the protocol fee comes out of amount_out before the
    // trader ever sees it - the slippage guard has to check against what
    // they actually receive, or min_amount_out stops meaning what callers
    // (including the frontend's own quote) expect it to mean. On a buy,
    // amount_out is gold and untouched by the fee, so it's unaffected.
    let receivable_amount_out = match direction {
        SwapDirection::SolToGold => amount_out,
        SwapDirection::GoldToSol => {
            let protocol_fee = protocol_fee_amount(amount_out)?;
            amount_out.checked_sub(protocol_fee).ok_or(AlphaTradeError::SwapMathOverflow)?
        }
    };
    require!(receivable_amount_out >= min_amount_out, AlphaTradeError::SlippageExceeded);

    let pool_bump = ctx.accounts.pool.bump;
    let signer_seeds: &[&[u8]] = &[POOL_SEED, &[pool_bump]];

    let protocol_fee_paid;

    match direction {
        SwapDirection::SolToGold => {
            // Protocol fee is an explicit extra SOL payment on top of
            // amount_in, not carved out of it - amount_out above was
            // quoted on the full, untouched amount_in, so this never
            // changes what the trader receives, only what they pay in
            // total (matches the frontend's unmodified quoteSwapAmountOut).
            let protocol_fee = protocol_fee_amount(amount_in)?;

            let cpi_accounts = anchor_lang::system_program::Transfer {
                from: ctx.accounts.trader.to_account_info(),
                to: ctx.accounts.pool.to_account_info(),
            };
            let cpi_ctx = CpiContext::new(anchor_lang::system_program::ID, cpi_accounts);
            anchor_lang::system_program::transfer(cpi_ctx, amount_in)?;

            let treasury_cpi_accounts = anchor_lang::system_program::Transfer {
                from: ctx.accounts.trader.to_account_info(),
                to: ctx.accounts.treasury.to_account_info(),
            };
            let treasury_cpi_ctx = CpiContext::new(anchor_lang::system_program::ID, treasury_cpi_accounts);
            anchor_lang::system_program::transfer(treasury_cpi_ctx, protocol_fee)?;

            // Pool pays xGOLD out of its vault, authorized by the pool
            // PDA's own signer seeds (it has no private key).
            let transfer_accounts = Transfer {
                from: ctx.accounts.gold_vault.to_account_info(),
                to: ctx.accounts.trader_gold_account.to_account_info(),
                authority: ctx.accounts.pool.to_account_info(),
            };
            let signer_seeds_outer = [signer_seeds];
            let transfer_ctx = CpiContext::new_with_signer(
                token::ID,
                transfer_accounts,
                &signer_seeds_outer,
            );
            token::transfer(transfer_ctx, amount_out)?;
            protocol_fee_paid = protocol_fee;
        }
        SwapDirection::GoldToSol => {
            // Trader pays xGOLD into the vault.
            let transfer_accounts = Transfer {
                from: ctx.accounts.trader_gold_account.to_account_info(),
                to: ctx.accounts.gold_vault.to_account_info(),
                authority: ctx.accounts.trader.to_account_info(),
            };
            let transfer_ctx = CpiContext::new(token::ID, transfer_accounts);
            token::transfer(transfer_ctx, amount_in)?;

            // Protocol fee is carved from amount_out (the SOL leg of this
            // direction) - the pool's reserve still decreases by the full
            // quoted amount_out (so next quote's reserve math stays
            // correct), it's just split on the way out between the
            // trader and the treasury instead of going entirely to the
            // trader. Direct lamport mutation, no CPI/signer involved on
            // either leg, so there's no ordering hazard here (unlike
            // remove_liquidity.rs, which combines a CPI-as-signer with a
            // direct mutation in the same instruction).
            let protocol_fee = protocol_fee_amount(amount_out)?;
            let trader_amount = amount_out
                .checked_sub(protocol_fee)
                .ok_or(AlphaTradeError::SwapMathOverflow)?;

            **ctx.accounts.pool.to_account_info().try_borrow_mut_lamports()? -= amount_out;
            **ctx.accounts.trader.to_account_info().try_borrow_mut_lamports()? += trader_amount;
            **ctx.accounts.treasury.to_account_info().try_borrow_mut_lamports()? += protocol_fee;
            protocol_fee_paid = protocol_fee;
        }
    }

    ctx.accounts.pool.total_swaps = ctx.accounts.pool.total_swaps.saturating_add(1);

    emit!(crate::events::SwapExecutedEvent {
        trader: ctx.accounts.trader.key(),
        direction,
        amount_in,
        amount_out,
        protocol_fee: protocol_fee_paid,
        timestamp: Clock::get()?.unix_timestamp,
    });

    Ok(())
}
