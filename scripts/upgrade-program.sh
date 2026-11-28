#!/usr/bin/env bash
# Upgrade the deployed Unknot program. Signs with the dedicated upgrade authority
# (~/.config/solana/upgrade-authority.json, written by cloud-setup.sh from
# UNKNOT_UPGRADE_AUTHORITY_KEYPAIR). The fee payer is the deploy wallet (id.json).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
AUTH="${UNKNOT_UPGRADE_AUTHORITY_FILE:-$HOME/.config/solana/upgrade-authority.json}"
[ -f "$AUTH" ] || { echo "missing $AUTH (set UNKNOT_UPGRADE_AUTHORITY_KEYPAIR and run scripts/cloud-setup.sh)" >&2; exit 1; }
: "${SOLANA_RPC_URL:?SOLANA_RPC_URL is required}"
PROGRAM_ID="$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["programId"])' "$ROOT/scripts/devnet.json")"
exec solana program deploy "$ROOT/target/deploy/unknot.so" \
  --program-id "$PROGRAM_ID" \
  --upgrade-authority "$AUTH" \
  --keypair "$HOME/.config/solana/id.json" \
  --url "$SOLANA_RPC_URL"
