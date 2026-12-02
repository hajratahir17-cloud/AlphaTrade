"""
Sign-In With Solana (SIWS) style wallet auth - the real fix for a gap in
the wallet-as-identity model: just receiving a wallet address string in a
request proves nothing, since Solana addresses are public and anyone can
type one in. This makes the wallet actually PROVE ownership by signing a
one-time challenge message with its private key (never sent to us - only
the signature is), verified here with the public key alone.

Flow:
  1. Frontend calls /api/auth/challenge?wallet=... -> gets a one-time message
  2. Frontend asks the connected wallet to sign that exact message
  3. Frontend calls /api/auth/verify with the signature -> gets a session
     token if the signature genuinely matches that wallet's public key
  4. All sensitive actions (manual trades, subscription upgrades) require
     that session token instead of a bare wallet string
"""
import os
import time
import base64
import secrets

import base58
from nacl.signing import VerifyKey
from nacl.exceptions import BadSignatureError

CHALLENGE_TTL_SECONDS = 5 * 60
SESSION_TTL_SECONDS = 24 * 60 * 60

_challenges: dict[str, dict] = {}  # wallet -> {message, expires_at}
_sessions: dict[str, dict] = {}  # token -> {wallet, expires_at}


def create_challenge(wallet: str) -> str:
    nonce = secrets.token_hex(16)
    message = f"Sign in to AlphaTrade\n\nWallet: {wallet}\nNonce: {nonce}\nIssued: {int(time.time())}"
    _challenges[wallet] = {"message": message, "expires_at": time.time() + CHALLENGE_TTL_SECONDS}
    return message


def verify_and_create_session(wallet: str, signature_b64: str) -> str:
    challenge = _challenges.get(wallet)
    if not challenge:
        raise ValueError("No pending challenge for this wallet - request a new one")
    if time.time() > challenge["expires_at"]:
        del _challenges[wallet]
        raise ValueError("Challenge expired - request a new one")

    try:
        public_key_bytes = base58.b58decode(wallet)
        signature_bytes = base64.b64decode(signature_b64)
        VerifyKey(public_key_bytes).verify(challenge["message"].encode("utf-8"), signature_bytes)
    except BadSignatureError:
        raise ValueError("Signature does not match this wallet - verification failed")
    except Exception as e:
        raise ValueError(f"Could not verify signature: {e}")

    del _challenges[wallet]  # one-time use - a replayed signature can't create a second session
    token = secrets.token_urlsafe(32)
    _sessions[token] = {"wallet": wallet, "expires_at": time.time() + SESSION_TTL_SECONDS}
    return token


def resolve_session(token: str) -> str:
    """Returns the verified wallet address for a session token, or raises if invalid/expired."""
    session = _sessions.get(token)
    if not session:
        raise ValueError("Invalid or expired session - please reconnect your wallet")
    if time.time() > session["expires_at"]:
        del _sessions[token]
        raise ValueError("Session expired - please reconnect your wallet")
    return session["wallet"]
