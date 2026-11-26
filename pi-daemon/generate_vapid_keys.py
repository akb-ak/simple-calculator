#!/usr/bin/env python3
"""
generate_vapid_keys.py — one-off VAPID keypair for web push (plan M4).

Web push requires the server to sign each push with a VAPID keypair; the
public half also has to reach the browser so it can subscribe. Run this once
on the Pi and paste the result into vapid_config.json (see
vapid_config.json.example) — never commit that file, it holds the private key.

Needs pi-daemon venv (py-vapid, a pywebpush dependency):
  ../pi-daemon/.venv/bin/python3 generate_vapid_keys.py   (from scraper/, or just
  .venv/bin/python3 generate_vapid_keys.py from pi-daemon/)

Usage:
  python3 generate_vapid_keys.py
"""

import base64
import json
import sys

try:
    from py_vapid import Vapid
except ImportError:
    sys.exit('py-vapid not found. Use the pi-daemon venv (it ships with pywebpush).')


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b'=').decode()


def main():
    v = Vapid()
    v.generate_keys()

    priv_nums = v.private_key.private_numbers()
    private_key = _b64url(priv_nums.private_value.to_bytes(32, 'big'))

    pub_nums = v.public_key.public_numbers()
    # Uncompressed EC point (0x04 || X || Y) — the exact form the browser's
    # PushManager.subscribe({applicationServerKey}) expects.
    public_key = _b64url(b'\x04' + pub_nums.x.to_bytes(32, 'big') + pub_nums.y.to_bytes(32, 'big'))

    print('Paste this into pi-daemon/vapid_config.json (never commit it):\n')
    print(json.dumps({
        'publicKey': public_key,
        'privateKey': private_key,
        'subject': 'mailto:you@revizenai.co.uk',
    }, indent=2))


if __name__ == '__main__':
    main()
