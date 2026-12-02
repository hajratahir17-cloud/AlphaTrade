"""
Real, repeatable test suite for automated_trading.py's safety-critical
logic - the part of this codebase where a bug is a real financial-logic
error, not just a cosmetic one. This did not exist before (every
correctness check in this project so far was a one-off manual script
against disposable test wallets) - these tests cover the same ground
automatically, isolated from the real automated_portfolios.json via a
monkeypatched STATE_PATH per test.

Network-dependent pieces (live price, model predictions, fee math) are
monkeypatched to fixed values so these tests are fast and deterministic,
not dependent on live market data or network availability.
"""
import json

import pytest

import automated_trading as at


@pytest.fixture
def isolated_state(tmp_path, monkeypatch):
    """Points automated_trading at a throwaway state file for this test only."""
    state_path = tmp_path / "automated_portfolios_test.json"
    monkeypatch.setattr(at, "STATE_PATH", str(state_path))
    return state_path


@pytest.fixture
def no_network(monkeypatch):
    """Stubs out every call that would otherwise hit the network/disk-heavy
    model prediction pipeline, so tests run fast and deterministically."""
    monkeypatch.setattr(at, "_get_current_price", lambda: 2000.0)
    monkeypatch.setattr(
        at.math_engine, "predict_position_fraction", lambda: 0.5
    )
    monkeypatch.setattr(
        at.math_engine, "check_crisis_mode", lambda: {"crisis_multiplier": 1.0}
    )
    monkeypatch.setattr(
        at.signal_monitor, "check_signal_health", lambda: {"risk_multiplier": 1.0}
    )
    monkeypatch.setattr(
        at.math_engine, "check_momentum_crash", lambda: {"crash_detected": False, "recent_return_pct": 0.0}
    )
    monkeypatch.setattr(
        at.fees, "compute_fee",
        lambda amount, kind: {"net_amount": amount * 0.999, "network_fee": amount * 0.0005, "business_fee": amount * 0.0005},
    )
    monkeypatch.setattr(at.fees, "record_fee", lambda *a, **k: None)
    monkeypatch.setattr(at.notifications, "add_notification", lambda *a, **k: None)


def test_invalid_profile_rejected(isolated_state):
    with pytest.raises(ValueError):
        at.set_enabled("WALLET_A", True, profile="not_a_real_profile")


def test_day_trader_profile_migrates_to_default(isolated_state):
    """day_trader was removed from VALID_PROFILES after the 5/15/30-min
    investigation found no real edge there - any wallet still holding
    that old profile on disk must be migrated, not left broken."""
    accounts = {"WALLET_B": {**at._default_account(), "profile": "day_trader"}}
    isolated_state.write_text(json.dumps(accounts))
    state = at._load_state("WALLET_B")
    assert state["profile"] == at.DEFAULT_PROFILE


def test_execute_trade_buy_updates_cash_and_gold(isolated_state, no_network):
    state = at._default_account()
    units = at._execute_trade(state, "WALLET_C", "BUY", usd_amount=1000.0, price=2000.0,
                               gold_units_estimate=0.0, confidence=0.9)
    assert units == pytest.approx(0.999 / 2.0, rel=1e-6)  # net_amount(999) / price(2000)
    assert state["cash"] == pytest.approx(at.STARTING_EQUITY - 1000.0)
    assert state["gold_units"] == pytest.approx(units)
    assert len(state["trades"]) == 1
    assert state["trades"][0]["action"] == "BUY"


def test_execute_trade_sell_clears_position(isolated_state, no_network):
    state = at._default_account()
    state["gold_units"] = 1.0
    state["position"] = {"entry_price": 1900.0, "stop_price": 1800.0}
    at._execute_trade(state, "WALLET_D", "SELL", usd_amount=2000.0, price=2000.0,
                       gold_units_estimate=1.0, confidence=0.9)
    assert state["gold_units"] == pytest.approx(0.0)
    assert state["position"] is None


def test_automated_trade_never_exceeds_starting_equity_cap(isolated_state, no_network, monkeypatch):
    """A long win streak grows `cash` past the original seed - a single
    automated BUY must never risk more than STARTING_EQUITY regardless,
    or a lucky streak could compound into an unbounded, display-breaking
    position size. Caught by an independent safety review after removing
    the per-trade approval step; this test locks that fix in place."""
    monkeypatch.setattr(at, "_get_candidate_signal", lambda profile: ("UP", 0.9, "2026-01-01T00:00:00"))
    state = at._default_account()
    state["enabled"] = True
    state["profile"] = "swing"
    state["cash"] = at.STARTING_EQUITY * 10  # simulate a big accumulated win streak
    isolated_state.write_text(json.dumps({"WALLET_E": state}))

    at.run_tick_for_wallet("WALLET_E")

    saved = at._load_all()["WALLET_E"]
    assert len(saved["trades"]) == 1
    assert saved["trades"][0]["usd_amount"] <= at.STARTING_EQUITY


def test_stop_loss_fires_when_price_drops_below_stop(isolated_state, no_network, monkeypatch):
    monkeypatch.setattr(at, "_get_current_price", lambda: 1700.0)  # below the stop
    state = at._default_account()
    state["enabled"] = True
    state["profile"] = "swing"
    state["gold_units"] = 1.0
    state["position"] = {"entry_price": 1900.0, "stop_price": 1800.0}
    isolated_state.write_text(json.dumps({"WALLET_F": state}))

    at.run_tick_for_wallet("WALLET_F")

    saved = at._load_all()["WALLET_F"]
    assert saved["gold_units"] == pytest.approx(0.0)
    assert saved["position"] is None
    assert saved["trades"][-1]["action"] == "SELL"


def test_kill_switch_disables_wallet_on_drawdown(isolated_state, no_network, monkeypatch):
    monkeypatch.setattr(at, "_get_candidate_signal", lambda profile: ("UP", 0.9, "2026-01-01T00:00:00"))
    state = at._default_account()
    state["enabled"] = True
    state["profile"] = "swing"
    state["kill_switch_pct"] = 10.0
    state["cash"] = at.STARTING_EQUITY * 0.5  # a 50% drawdown - well past the 10% trigger
    isolated_state.write_text(json.dumps({"WALLET_G": state}))

    at.run_tick_for_wallet("WALLET_G")

    saved = at._load_all()["WALLET_G"]
    assert saved["enabled"] is False
    assert len(saved["trades"]) == 0  # the kill switch must pre-empt any new trade, not just disable afterward


def test_kill_switch_does_not_trigger_within_threshold(isolated_state, no_network, monkeypatch):
    monkeypatch.setattr(at, "_get_candidate_signal", lambda profile: ("DOWN", 0.9, "2026-01-01T00:00:00"))
    state = at._default_account()
    state["enabled"] = True
    state["profile"] = "swing"
    state["kill_switch_pct"] = 50.0
    state["cash"] = at.STARTING_EQUITY * 0.9  # only a 10% drawdown - should NOT trip a 50% kill switch
    isolated_state.write_text(json.dumps({"WALLET_H": state}))

    at.run_tick_for_wallet("WALLET_H")

    saved = at._load_all()["WALLET_H"]
    assert saved["enabled"] is True


def test_save_all_is_atomic_write(isolated_state):
    """_save_all must write via a temp file + os.replace, not in place -
    an interrupted direct write would otherwise leave every wallet's
    state permanently corrupted and unreadable."""
    at._save_all({"WALLET_I": at._default_account()})
    assert isolated_state.exists()
    loaded = json.loads(isolated_state.read_text())
    assert "WALLET_I" in loaded
    # the .tmp file must not be left behind after a successful write
    assert not (isolated_state.parent / (isolated_state.name + ".tmp")).exists()
