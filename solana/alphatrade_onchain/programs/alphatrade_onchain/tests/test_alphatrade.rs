// End-to-end tests run against LiteSVM, a lightweight in-memory Solana
// runtime - these actually EXECUTE every instruction and check the
// resulting on-chain account state, unlike `anchor build` which only
// checks the code compiles.
use {
    anchor_lang::{
        prelude::Pubkey,
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    litesvm::LiteSVM,
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const PRO_TIER_PRICE_LAMPORTS: u64 = alphatrade_onchain::constants::PRO_TIER_PRICE_LAMPORTS;

fn setup() -> (LiteSVM, Pubkey) {
    let program_id = alphatrade_onchain::id();
    let mut svm = LiteSVM::new();
    let bytes = include_bytes!(concat!(
        env!("CARGO_TARGET_TMPDIR"),
        "/../deploy/alphatrade_onchain.so"
    ));
    svm.add_program(program_id, bytes).unwrap();
    (svm, program_id)
}

fn send(svm: &mut LiteSVM, payer: &Keypair, ix: Instruction, extra_signers: &[&Keypair]) -> Result<(), String> {
    let blockhash = svm.latest_blockhash();
    let msg = Message::new_with_blockhash(&[ix], Some(&payer.pubkey()), &blockhash);
    let mut signers: Vec<&Keypair> = vec![payer];
    signers.extend_from_slice(extra_signers);
    let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(msg), &signers).unwrap();
    svm.send_transaction(tx).map(|_| ()).map_err(|e| format!("{e:?}"))
}

#[test]
fn record_trade_writes_correct_data_and_increments_index() {
    let (mut svm, program_id) = setup();
    let trader = Keypair::new();
    svm.airdrop(&trader.pubkey(), 1_000_000_000).unwrap();

    let (trader_counter, _) =
        Pubkey::find_program_address(&[alphatrade_onchain::constants::TRADER_COUNTER_SEED, trader.pubkey().as_ref()], &program_id);

    // --- First trade: a $100.00 BUY at $4,195.87, trade_index should be 0 ---
    let (trade_0, _) = Pubkey::find_program_address(
        &[alphatrade_onchain::constants::TRADE_SEED, trader.pubkey().as_ref(), &0u64.to_le_bytes()],
        &program_id,
    );
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::RecordTrade {
            action: alphatrade_onchain::TradeAction::Buy,
            usd_amount: 10_000,   // $100.00 in cents
            price: 419_587,       // $4,195.87 in cents
            gold_units: 23_833,   // micro-units
        }
        .data(),
        alphatrade_onchain::accounts::RecordTrade {
            trader: trader.pubkey(),
            trader_counter,
            trade_record: trade_0,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &trader, ix, &[]).expect("first record_trade should succeed");

    let record_data = svm.get_account(&trade_0).unwrap().data;
    let mut slice: &[u8] = &record_data;
    let record = alphatrade_onchain::state::TradeRecord::try_deserialize(&mut slice).unwrap();
    assert_eq!(record.trader, trader.pubkey());
    assert_eq!(record.action, alphatrade_onchain::TradeAction::Buy);
    assert_eq!(record.usd_amount, 10_000);
    assert_eq!(record.price, 419_587);
    assert_eq!(record.gold_units, 23_833);
    assert_eq!(record.trade_index, 0);

    let counter_data = svm.get_account(&trader_counter).unwrap().data;
    let mut slice: &[u8] = &counter_data;
    let counter = alphatrade_onchain::state::TraderCounter::try_deserialize(&mut slice).unwrap();
    assert_eq!(counter.trader, trader.pubkey());
    assert_eq!(counter.trade_count, 1);

    // --- Second trade: a SELL, must land at index 1, not overwrite index 0 ---
    let (trade_1, _) = Pubkey::find_program_address(
        &[alphatrade_onchain::constants::TRADE_SEED, trader.pubkey().as_ref(), &1u64.to_le_bytes()],
        &program_id,
    );
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::RecordTrade {
            action: alphatrade_onchain::TradeAction::Sell,
            usd_amount: 5_000,
            price: 420_000,
            gold_units: 11_904,
        }
        .data(),
        alphatrade_onchain::accounts::RecordTrade {
            trader: trader.pubkey(),
            trader_counter,
            trade_record: trade_1,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &trader, ix, &[]).expect("second record_trade should succeed");

    let record_data = svm.get_account(&trade_1).unwrap().data;
    let mut slice: &[u8] = &record_data;
    let record = alphatrade_onchain::state::TradeRecord::try_deserialize(&mut slice).unwrap();
    assert_eq!(record.action, alphatrade_onchain::TradeAction::Sell);
    assert_eq!(record.trade_index, 1);

    // The first trade's record must still be intact, untouched by the second.
    let record_data = svm.get_account(&trade_0).unwrap().data;
    let mut slice: &[u8] = &record_data;
    let record_0_again = alphatrade_onchain::state::TradeRecord::try_deserialize(&mut slice).unwrap();
    assert_eq!(record_0_again.trade_index, 0);
    assert_eq!(record_0_again.action, alphatrade_onchain::TradeAction::Buy);

    let counter_data = svm.get_account(&trader_counter).unwrap().data;
    let mut slice: &[u8] = &counter_data;
    let counter = alphatrade_onchain::state::TraderCounter::try_deserialize(&mut slice).unwrap();
    assert_eq!(counter.trade_count, 2);
}

#[test]
fn upgrade_subscription_charges_sol_and_sets_pro_tier() {
    let (mut svm, program_id) = setup();
    let wallet = Keypair::new();
    svm.airdrop(&wallet.pubkey(), 1_000_000_000).unwrap();

    let (subscription, _) =
        Pubkey::find_program_address(&[alphatrade_onchain::constants::SUBSCRIPTION_SEED, wallet.pubkey().as_ref()], &program_id);
    let (treasury, _) = Pubkey::find_program_address(&[alphatrade_onchain::constants::TREASURY_SEED], &program_id);

    let balance_before = svm.get_balance(&wallet.pubkey()).unwrap();

    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::UpgradeSubscription {
            tier: alphatrade_onchain::state::SubscriptionTier::Pro,
        }
        .data(),
        alphatrade_onchain::accounts::UpgradeSubscription {
            wallet: wallet.pubkey(),
            subscription,
            treasury,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &wallet, ix, &[]).expect("upgrade_subscription should succeed with enough SOL");

    // The wallet's balance should have dropped by at least the Pro price
    // (plus a small, variable amount of transaction/rent fees).
    let balance_after = svm.get_balance(&wallet.pubkey()).unwrap();
    assert!(balance_before - balance_after >= PRO_TIER_PRICE_LAMPORTS);

    // The treasury should have received exactly the Pro price.
    let treasury_balance = svm.get_balance(&treasury).unwrap();
    assert_eq!(treasury_balance, PRO_TIER_PRICE_LAMPORTS);

    let sub_data = svm.get_account(&subscription).unwrap().data;
    let mut slice: &[u8] = &sub_data;
    let sub = alphatrade_onchain::state::Subscription::try_deserialize(&mut slice).unwrap();
    assert_eq!(sub.wallet, wallet.pubkey());
    assert_eq!(sub.tier, alphatrade_onchain::SubscriptionTier::Pro);
    assert!(sub.expires_at > 0);
}

#[test]
fn upgrade_subscription_fails_without_enough_sol() {
    let (mut svm, program_id) = setup();
    let wallet = Keypair::new();
    // Airdrop far less than the Pro price - the payment CPI itself should
    // reject this, proving there's no way to get a "free" upgrade.
    svm.airdrop(&wallet.pubkey(), 1_000).unwrap();

    let (subscription, _) =
        Pubkey::find_program_address(&[alphatrade_onchain::constants::SUBSCRIPTION_SEED, wallet.pubkey().as_ref()], &program_id);
    let (treasury, _) = Pubkey::find_program_address(&[alphatrade_onchain::constants::TREASURY_SEED], &program_id);

    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::UpgradeSubscription {
            tier: alphatrade_onchain::state::SubscriptionTier::Pro,
        }
        .data(),
        alphatrade_onchain::accounts::UpgradeSubscription {
            wallet: wallet.pubkey(),
            subscription,
            treasury,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let result = send(&mut svm, &wallet, ix, &[]);
    assert!(result.is_err(), "upgrading without enough SOL must fail, not silently succeed");
}

#[test]
fn only_configured_admin_can_withdraw_treasury() {
    let (mut svm, program_id) = setup();
    let deployer = Keypair::new();
    let attacker = Keypair::new();
    let payer = Keypair::new();
    svm.airdrop(&deployer.pubkey(), 1_000_000_000).unwrap();
    svm.airdrop(&attacker.pubkey(), 1_000_000_000).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();

    let (config, _) = Pubkey::find_program_address(&[alphatrade_onchain::constants::CONFIG_SEED], &program_id);
    let (treasury, _) = Pubkey::find_program_address(&[alphatrade_onchain::constants::TREASURY_SEED], &program_id);

    // Deployer sets themselves as admin via initialize_config.
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::InitializeConfig {}.data(),
        alphatrade_onchain::accounts::InitializeConfig {
            deployer: deployer.pubkey(),
            config,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &deployer, ix, &[]).expect("initialize_config should succeed the first time");

    // Fund the treasury the normal way, via a real subscription payment.
    let (subscription, _) =
        Pubkey::find_program_address(&[alphatrade_onchain::constants::SUBSCRIPTION_SEED, payer.pubkey().as_ref()], &program_id);
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::UpgradeSubscription {
            tier: alphatrade_onchain::state::SubscriptionTier::Pro,
        }
        .data(),
        alphatrade_onchain::accounts::UpgradeSubscription {
            wallet: payer.pubkey(),
            subscription,
            treasury,
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &payer, ix, &[]).expect("funding the treasury via a real subscription payment should succeed");
    assert_eq!(svm.get_balance(&treasury).unwrap(), PRO_TIER_PRICE_LAMPORTS);

    // The attacker (not the configured admin) tries to withdraw - must fail.
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::WithdrawTreasury { amount: PRO_TIER_PRICE_LAMPORTS }.data(),
        alphatrade_onchain::accounts::WithdrawTreasury {
            config,
            authority: attacker.pubkey(),
            treasury,
            destination: attacker.pubkey(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    let result = send(&mut svm, &attacker, ix, &[]);
    assert!(result.is_err(), "a non-admin wallet must not be able to withdraw the treasury");

    // The real admin withdraws - must succeed, and the treasury balance
    // should reflect exactly what was taken out.
    let ix = Instruction::new_with_bytes(
        program_id,
        &alphatrade_onchain::instruction::WithdrawTreasury { amount: PRO_TIER_PRICE_LAMPORTS }.data(),
        alphatrade_onchain::accounts::WithdrawTreasury {
            config,
            authority: deployer.pubkey(),
            treasury,
            destination: deployer.pubkey(),
            system_program: system_program::ID,
        }
        .to_account_metas(None),
    );
    send(&mut svm, &deployer, ix, &[]).expect("the real admin should be able to withdraw");
    // get_balance returns None (not Some(0)) once an account's lamports hit
    // zero - a System-owned account with no lamports and no data genuinely
    // ceases to exist on Solana, it isn't just "an account worth nothing".
    assert_eq!(svm.get_balance(&treasury).unwrap_or(0), 0);
}
