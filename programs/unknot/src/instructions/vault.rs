//! Helpers for the round vault: ATA(round, cluster.mint, cluster.token_program).

use anchor_lang::prelude::*;

use crate::{constants::*, errors::UnknotError};

/// Checks that `vault` is a token account owned by `token_program`, for `mint`,
/// with `round` as its owner, and returns its balance.
pub fn vault_balance(
    vault: &AccountInfo,
    token_program: &Pubkey,
    mint: &Pubkey,
    round: &Pubkey,
) -> Result<u64> {
    require_keys_eq!(*vault.owner, *token_program, UnknotError::BadVault);
    let data = vault.try_borrow_data()?;
    require!(data.len() >= TOKEN_ACCOUNT_LEN, UnknotError::BadVault);
    let account_mint = data.get(0..32).ok_or(UnknotError::BadVault)?;
    let account_owner = data.get(32..64).ok_or(UnknotError::BadVault)?;
    require!(
        account_mint == mint.as_ref() && account_owner == round.as_ref(),
        UnknotError::BadVault
    );
    let amount: [u8; 8] = data
        .get(64..72)
        .ok_or(UnknotError::BadVault)?
        .try_into()
        .map_err(|_| UnknotError::BadVault)?;
    Ok(u64::from_le_bytes(amount))
}

/// Reads `decimals` from a plain (extension-free) mint account.
pub fn mint_decimals(mint: &AccountInfo) -> Result<u8> {
    let data = mint.try_borrow_data()?;
    require!(data.len() >= MINT_LEN, UnknotError::UnsupportedMint);
    data.get(MINT_DECIMALS_OFFSET)
        .copied()
        .ok_or_else(|| UnknotError::UnsupportedMint.into())
}
