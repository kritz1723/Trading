"""Locks the data file with a passphrase, because the page it sits on is public.

The browser unlocks it with the same recipe (site/unlock.js): PBKDF2-SHA256 to
turn the passphrase into a key, then AES-256-GCM.
"""
from __future__ import annotations

import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.hashes import SHA256
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

ROUNDS = 600_000
SHORTEST = 16


def lock(text: str, passphrase: str) -> dict:
    # Anyone can download the locked file and guess offline, so short ones are refused.
    if len(passphrase) < SHORTEST:
        raise ValueError(f"APP_PASSPHRASE must have at least {SHORTEST} characters. Four or five random words work well.")
    salt, nonce = os.urandom(16), os.urandom(12)
    key = PBKDF2HMAC(SHA256(), 32, salt, ROUNDS).derive(passphrase.encode())
    sealed = AESGCM(key).encrypt(nonce, text.encode(), None)
    pack = lambda raw: base64.b64encode(raw).decode()
    return {"locked": True, "rounds": ROUNDS, "salt": pack(salt), "nonce": pack(nonce), "data": pack(sealed)}
