use anchor_lang::prelude::*;

use crate::{constants::*, error::AlphaTradeError, state::*};

#[derive(Accounts)]
pub struct RecordTrade<'info> {
    // The trader must sign this instruction themselves. This is the whole
    // point of putting trades on-chain: the resulting record is genuinely
    // authorized by the trader's own wallet, not something our backend
    // could fake under someone else's name.
    #[account(mut)]
    pub trader: Signer<'info>,

    // Auto-created the first time this wallet ever trades (init_if_needed),
    // then just read-and-incremented on every trade after that. Its only
    // job is handing out the next trade_index (0, 1, 2, ...) so each
    // TradeRecord below gets its own unique on-chain address.
    #[account(
        init_if_needed,
        payer = trader,
        space = 8 + TraderCounter::INIT_SPACE,
        seeds = [TRADER_COUNTER_SEED, trader.key().as_ref()],
        bump
    )]
    pub trader_counter: Account<'info, TraderCounter>,

    // The actual immutable trade record being created right now. Its
    // address is derived from the trader's key + their current trade
    // count, so no two trades can ever collide or overwrite each other.
    #[account(
        init,
        payer = trader,
        space = 8 + TradeRecord::INIT_SPACE,
        seeds = [TRADE_SEED, trader.key().as_ref(), trader_counter.trade_count.to_le_bytes().as_ref()],
        bump
    )]
    pub trade_record: Account<'info, TradeRecord>,

    pub system_program: Program<'info, System>,
}

pub fn handle_record_trade(
    ctx: Context<RecordTrade>,
    action: TradeAction,
    usd_amount: u64,
    price: u64,
    gold_units: u64,
) -> Result<()> {
    let trader_counter = &mut ctx.accounts.trader_counter;
    // On a brand-new wallet's first trade, init_if_needed just created this
    // account with every field defaulting to zero - stamp it with the
    // trader's key now so it's identifiable from this point on.
    if trader_counter.trader == Pubkey::default() {
        trader_counter.trader = ctx.accounts.trader.key();
    }

    let trade_record = &mut ctx.accounts.trade_record;
    trade_record.trader = ctx.accounts.trader.key();
    trade_record.action = action;
    trade_record.usd_amount = usd_amount;
    trade_record.price = price;
    trade_record.gold_units = gold_units;
    trade_record.timestamp = Clock::get()?.unix_timestamp;
    trade_record.trade_index = trader_counter.trade_count;

    trader_counter.trade_count = trader_counter
        .trade_count
        .checked_add(1)
        .ok_or(AlphaTradeError::TradeCounterOverflow)?;

    emit!(crate::events::TradeRecordedEvent {
        trader: trade_record.trader,
        action: trade_record.action,
        usd_amount: trade_record.usd_amount,
        price: trade_record.price,
        gold_units: trade_record.gold_units,
        trade_index: trade_record.trade_index,
        timestamp: trade_record.timestamp,
    });

    Ok(())
}
