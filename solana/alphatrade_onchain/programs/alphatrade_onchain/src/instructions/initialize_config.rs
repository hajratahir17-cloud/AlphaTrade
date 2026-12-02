use anchor_lang::prelude::*;

use crate::{constants::*, state::*};

#[derive(Accounts)]
pub struct InitializeConfig<'info> {
    // Whoever pays for and calls this instruction becomes the permanent
    // admin authority - there is no separate "set admin" step, and no way
    // to call this twice (the `init` constraint below fails if the Config
    // PDA already exists). In practice: call this once, immediately after
    // deploying the program, from your own wallet.
    #[account(mut)]
    pub deployer: Signer<'info>,

    #[account(
        init,
        payer = deployer,
        space = 8 + Config::INIT_SPACE,
        seeds = [CONFIG_SEED],
        bump
    )]
    pub config: Account<'info, Config>,

    pub system_program: Program<'info, System>,
}

pub fn handle_initialize_config(ctx: Context<InitializeConfig>) -> Result<()> {
    ctx.accounts.config.authority = ctx.accounts.deployer.key();
    Ok(())
}
