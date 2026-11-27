#!/usr/bin/env bash
# Cloud session setup for Unknot (Claude Code on the web).
# Idempotent: every step checks first and is skipped when already done,
# so a fully provisioned container exits in well under a second.
#
# Installs: Solana CLI 4.1.2, Anchor 1.2.2 (avm, built from source),
# platform-tools v1.57, numpy/scipy/networkx, reference repos in
# ~/unknot-refs (anchor pinned to v1.2.2) and the solana-dev skill.
#
# Runs from the SessionStart hook in .claude/settings.json (in background,
# log: /tmp/cloud-setup.log). Can also be run by hand.
set -euo pipefail

if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ] && [ "${FORCE_CLOUD_SETUP:-}" != "1" ]; then
  echo "not a cloud session; skipping (set FORCE_CLOUD_SETUP=1 to run anyway)"
  exit 0
fi

SOLANA_VERSION="4.1.2"
ANCHOR_VERSION="1.2.2"
PLATFORM_TOOLS_VERSION="v1.57"
REFS_DIR="$HOME/unknot-refs"
SOLANA_BIN="$HOME/.local/share/solana/install/active_release/bin"
PT_DIR="$HOME/.cache/solana/$PLATFORM_TOOLS_VERSION/platform-tools"
SKILL_DIR="$HOME/.claude/skills/solana-dev"
REPOS=(
  solana-foundation/anchor
  solana-foundation/program-examples
  LiteSVM/litesvm
  brimigs/anchor-litesvm
  codama-idl/codama
  solana-foundation/kora
  OpenPEPPOL/peppol-bis-invoice-3
  solana-foundation/solana-dev-skill
)

export PATH="$SOLANA_BIN:$HOME/.avm/bin:$HOME/.cargo/bin:$PATH"

# One run at a time (hook may fire on startup, resume, clear, compact).
exec 9>/tmp/cloud-setup.lock
flock -n 9 || { echo "another cloud-setup run is in progress; exiting"; exit 0; }

log() { echo "[cloud-setup $(date +%H:%M:%S)] $*"; }
START=$(date +%s)

# --- PATH in shell profiles ------------------------------------------------
for rc in "$HOME/.bashrc" "$HOME/.profile"; do
  grep -qs 'solana/install/active_release/bin' "$rc" ||
    echo 'export PATH="$HOME/.local/share/solana/install/active_release/bin:$PATH"' >> "$rc"
done

# --- Solana CLI ------------------------------------------------------------
if solana --version 2>/dev/null | grep -q "solana-cli $SOLANA_VERSION "; then
  log "solana $SOLANA_VERSION: ok"
else
  log "installing solana $SOLANA_VERSION"
  sh -c "$(curl -sSfL "https://release.anza.xyz/v$SOLANA_VERSION/install")"
  solana --version
fi

# --- AVM + Anchor ----------------------------------------------------------
if avm --version 2>/dev/null | grep -q "avm $ANCHOR_VERSION"; then
  log "avm $ANCHOR_VERSION: ok"
else
  log "installing avm $ANCHOR_VERSION"
  cargo install --git https://github.com/solana-foundation/anchor --tag "v$ANCHOR_VERSION" avm --locked --force
fi

if [ -x "$HOME/.avm/bin/anchor-$ANCHOR_VERSION" ]; then
  log "anchor $ANCHOR_VERSION binary: ok"
else
  # Prebuilt binaries need GitHub attestation API access, which the cloud
  # proxy blocks for repos outside the session; build from source instead.
  log "building anchor $ANCHOR_VERSION from source (several minutes)"
  avm install "$ANCHOR_VERSION" --from-source
fi

if [ "$(cat "$HOME/.avm/.version" 2>/dev/null)" = "$ANCHOR_VERSION" ]; then
  log "avm use $ANCHOR_VERSION: ok"
else
  avm use "$ANCHOR_VERSION"
fi

# --- platform-tools --------------------------------------------------------
# cargo-build-sbf looks up "releases/latest" and uses the GitHub REST API for
# --install-only; both are blocked by the proxy. An empty target dir skips the
# version lookup, and a normal build-sbf run downloads the release asset
# directly (it replaces the empty dir).
if [ -x "$PT_DIR/rust/bin/rustc" ]; then
  log "platform-tools $PLATFORM_TOOLS_VERSION: ok"
else
  log "installing platform-tools $PLATFORM_TOOLS_VERSION"
  rm -rf "$PT_DIR"
  mkdir -p "$PT_DIR"
  tmp=$(mktemp -d)
  mkdir -p "$tmp/src"
  printf '[package]\nname = "pt-bootstrap"\nversion = "0.1.0"\nedition = "2021"\n[lib]\ncrate-type = ["cdylib"]\n[workspace]\n' > "$tmp/Cargo.toml"
  echo '#![no_std] #[panic_handler] fn p(_: &core::panic::PanicInfo) -> ! { loop {} }' > "$tmp/src/lib.rs"
  (cd "$tmp" && cargo build-sbf --tools-version "$PLATFORM_TOOLS_VERSION")
  rm -rf "$tmp"
  [ -x "$PT_DIR/rust/bin/rustc" ] || { log "platform-tools install failed"; exit 1; }
fi

# --- Python packages -------------------------------------------------------
if python3 -I -c 'import importlib.util as u, sys; sys.exit(any(u.find_spec(m) is None for m in ("numpy","scipy","networkx")))'; then
  log "numpy/scipy/networkx: ok"
else
  log "installing numpy scipy networkx"
  python3 -m pip install --quiet numpy scipy networkx
fi

# --- Reference repos -------------------------------------------------------
mkdir -p "$REFS_DIR"
for r in "${REPOS[@]}"; do
  d="$REFS_DIR/${r#*/}"
  if [ -d "$d/.git" ]; then
    continue
  fi
  log "cloning $r"
  rm -rf "$d"
  git clone -q --depth 1 "https://github.com/$r.git" "$d"
done

anchor_ref="$REFS_DIR/anchor"
if [ "$(git -C "$anchor_ref" describe --tags --exact-match 2>/dev/null)" = "v$ANCHOR_VERSION" ]; then
  log "refs ok; anchor ref at v$ANCHOR_VERSION"
else
  log "checking out anchor v$ANCHOR_VERSION"
  git -C "$anchor_ref" fetch -q --depth 1 origin tag "v$ANCHOR_VERSION"
  git -C "$anchor_ref" checkout -q "v$ANCHOR_VERSION"
fi

# --- solana-dev skill ------------------------------------------------------
if [ -f "$SKILL_DIR/SKILL.md" ]; then
  log "solana-dev skill: ok"
else
  log "copying solana-dev skill"
  mkdir -p "$HOME/.claude/skills"
  cp -r "$REFS_DIR/solana-dev-skill/skills/solana-dev" "$SKILL_DIR"
fi

log "done in $(( $(date +%s) - START ))s"
