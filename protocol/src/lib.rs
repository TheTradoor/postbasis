//! Experimental SOL vault. A fee-payer signature never authorizes a withdrawal.
//! The wire format is specified in docs/protocol.md and shared with src/protocol.mjs.
#![allow(unexpected_cfgs)]

use solana_account_info::{next_account_info, AccountInfo};
use solana_clock::Clock;
use solana_cpi::invoke_signed;
use solana_falcon512::{Falcon512Pubkey, Falcon512Signature};
use solana_program_error::ProgramError;
use solana_pubkey::Pubkey;
use solana_rent::Rent;
use solana_sha256_hasher::hashv;
use solana_system_interface::{instruction as system_instruction, program as system_program};
use solana_sysvar::Sysvar;

pub const STATE_LEN: usize = 2825;
pub const ACTION_LEN: usize = 197;
pub const KEY_LEN: usize = 897;
pub const SIG_LEN: usize = 666;
// Stable v1 wire identifiers. Product renames must not change signed bytes.
pub const DOMAIN: &[u8; 8] = b"AVENOR\0\x01";
const MAGIC: &[u8; 8] = b"AVENOR01";
const OP_KEY: usize = 125;
const REC_KEY: usize = OP_KEY + KEY_LEN;
const PENDING: usize = REC_KEY + KEY_LEN;
const READY: usize = PENDING + 1;
const NEXT_KEY: usize = READY + 8;

#[cfg(not(feature = "no-entrypoint"))]
solana_program_entrypoint::entrypoint!(process_instruction);

#[derive(Clone, Copy, Debug, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    InvalidState = 1,
    InvalidDomain,
    StaleConfiguration,
    InvalidNonce,
    Expired,
    InvalidSignature,
    InvalidKey,
    RecoveryPending,
    NoRecovery,
    TooEarly,
    CounterExhausted,
    InvalidAmount,
    InvalidProof,
    InvalidFields,
}
fn err(e: VaultError) -> ProgramError {
    ProgramError::Custom(e as u32)
}
fn read64(b: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(b[o..o + 8].try_into().unwrap())
}
fn read32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
fn put64(b: &mut [u8], o: usize, n: u64) {
    b[o..o + 8].copy_from_slice(&n.to_le_bytes());
}
fn put32(b: &mut [u8], o: usize, n: u32) {
    b[o..o + 4].copy_from_slice(&n.to_le_bytes());
}
fn check_writable(a: &AccountInfo) -> Result<(), ProgramError> {
    if !a.is_writable {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

/// Uses the standard SHAKE256 variant, with strict public-key decoding.
pub fn verify_signature(key: &[u8], message: &[u8], signature: &[u8]) -> Result<(), ProgramError> {
    let public = Falcon512Pubkey::<false>::try_from_slice(key)?;
    let prepared = public.try_prepare_pubkey()?;
    let signature = Falcon512Signature::try_from_slice(signature)?;
    if !signature.verify_with_prepared(message, &prepared) {
        return Err(err(VaultError::InvalidSignature));
    }
    Ok(())
}

fn validate_vault(program: &Pubkey, vault: &AccountInfo) -> Result<(), ProgramError> {
    check_writable(vault)?;
    if vault.owner != program || vault.data_len() != STATE_LEN || vault.executable {
        return Err(err(VaultError::InvalidState));
    }
    let d = vault.try_borrow_data()?;
    if &d[0..8] != MAGIC || d[PENDING] > 1 {
        return Err(err(VaultError::InvalidState));
    }
    let bump = [d[104]];
    let expected =
        Pubkey::create_program_address(&[b"avenor", &d[40..72], &d[72..104], &bump], program)?;
    if expected != *vault.key {
        return Err(err(VaultError::InvalidState));
    }
    Ok(())
}

pub fn process_instruction(
    program: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
) -> Result<(), ProgramError> {
    match input.first() {
        Some(0) => initialize(program, accounts, &input[1..]),
        Some(1) => execute(program, accounts, &input[1..]),
        Some(2) if input.len() == 1 => complete_recovery(program, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn initialize(
    program: &Pubkey,
    accounts: &[AccountInfo],
    input: &[u8],
) -> Result<(), ProgramError> {
    // cluster | salt | delay | operator | recovery | expiry | both possession signatures
    const PREFIX: usize = 32 + 32 + 8 + KEY_LEN * 2 + 8;
    if input.len() != PREFIX + SIG_LEN * 2 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let iter = &mut accounts.iter();
    let payer = next_account_info(iter)?;
    let vault = next_account_info(iter)?;
    let system = next_account_info(iter)?;
    if !payer.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    check_writable(payer)?;
    check_writable(vault)?;
    if *system.key != system_program::ID
        || vault.owner != &system_program::ID
        || !vault.data_is_empty()
    {
        return Err(err(VaultError::InvalidState));
    }
    let delay = read64(input, 64);
    if delay < 10 {
        return Err(err(VaultError::InvalidFields));
    }
    let operator = &input[72..72 + KEY_LEN];
    let recovery = &input[72 + KEY_LEN..72 + KEY_LEN * 2];
    if operator == recovery {
        return Err(err(VaultError::InvalidKey));
    }
    let expiry = read64(input, 72 + KEY_LEN * 2);
    let slot = Clock::get()?.slot;
    if expiry < slot || expiry > slot.saturating_add(150) {
        return Err(err(VaultError::Expired));
    }
    // Commit the address to the initial PQ owners, namespace, salt and policy.
    // A compromised classical creator cannot substitute keys at the intended PDA.
    let commitment = hashv(&[b"AVENOR\0\x02", &input[..72], operator, recovery]);
    let (address, bump) = Pubkey::find_program_address(
        &[b"avenor", payer.key.as_ref(), commitment.as_ref()],
        program,
    );
    if address != *vault.key {
        return Err(err(VaultError::InvalidDomain));
    }
    let mut message = Vec::with_capacity(216);
    message.extend_from_slice(b"AVENOR\0\0");
    message.extend_from_slice(&input[..32]);
    message.extend_from_slice(program.as_ref());
    message.extend_from_slice(vault.key.as_ref());
    message.extend_from_slice(payer.key.as_ref());
    message.extend_from_slice(&input[32..72]);
    message.extend_from_slice(hashv(&[operator, recovery]).as_ref());
    message.extend_from_slice(&expiry.to_le_bytes());
    verify_signature(operator, &message, &input[PREFIX..PREFIX + SIG_LEN])?;
    verify_signature(recovery, &message, &input[PREFIX + SIG_LEN..])?;
    let reserve = Rent::get()?.minimum_balance(STATE_LEN);
    let bump_seed = [bump];
    let seeds: &[&[u8]] = &[
        b"avenor",
        payer.key.as_ref(),
        commitment.as_ref(),
        &bump_seed,
    ];
    if vault.lamports() == 0 {
        invoke_signed(
            &system_instruction::create_account(
                payer.key,
                vault.key,
                reserve,
                STATE_LEN as u64,
                program,
            ),
            &[payer.clone(), vault.clone(), system.clone()],
            &[seeds],
        )?;
    } else {
        // A third party may pre-fund a PDA. Do not let dust prevent initialization.
        let missing = reserve.saturating_sub(vault.lamports());
        if missing > 0 {
            invoke_signed(
                &system_instruction::transfer(payer.key, vault.key, missing),
                &[payer.clone(), vault.clone(), system.clone()],
                &[],
            )?;
        }
        invoke_signed(
            &system_instruction::allocate(vault.key, STATE_LEN as u64),
            &[vault.clone(), system.clone()],
            &[seeds],
        )?;
        invoke_signed(
            &system_instruction::assign(vault.key, program),
            &[vault.clone(), system.clone()],
            &[seeds],
        )?;
    }
    let mut d = vault.try_borrow_mut_data()?;
    d.fill(0);
    d[..8].copy_from_slice(MAGIC);
    d[8..40].copy_from_slice(&input[..32]);
    d[40..72].copy_from_slice(payer.key.as_ref());
    d[72..104].copy_from_slice(commitment.as_ref());
    d[104] = bump;
    put32(&mut d, 105, 1);
    put64(&mut d, 117, delay);
    d[OP_KEY..OP_KEY + KEY_LEN].copy_from_slice(operator);
    d[REC_KEY..REC_KEY + KEY_LEN].copy_from_slice(recovery);
    Ok(())
}

fn execute(program: &Pubkey, accounts: &[AccountInfo], input: &[u8]) -> Result<(), ProgramError> {
    if input.len() < ACTION_LEN + SIG_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let action = &input[..ACTION_LEN];
    let kind = action[124];
    let key_action = matches!(kind, 2 | 3 | 5);
    if !(1..=5).contains(&kind)
        || input.len() != ACTION_LEN + SIG_LEN + if key_action { KEY_LEN + SIG_LEN } else { 0 }
    {
        return Err(ProgramError::InvalidInstructionData);
    }
    let iter = &mut accounts.iter();
    let vault = next_account_info(iter)?;
    validate_vault(program, vault)?;
    let slot = Clock::get()?.slot;
    let d = vault.try_borrow_data()?;
    if &action[..8] != DOMAIN
        || action[8..40] != d[8..40]
        || &action[40..72] != program.as_ref()
        || &action[72..104] != vault.key.as_ref()
    {
        return Err(err(VaultError::InvalidDomain));
    }
    let version = read32(&d, 105);
    let nonce = read64(&d, 109);
    if read32(action, 104) != version {
        return Err(err(VaultError::StaleConfiguration));
    }
    if read64(action, 108) != nonce {
        return Err(err(VaultError::InvalidNonce));
    }
    let next_nonce = nonce
        .checked_add(1)
        .ok_or(err(VaultError::CounterExhausted))?;
    let expiry = read64(action, 116);
    if expiry < slot || expiry > slot.saturating_add(150) {
        return Err(err(VaultError::Expired));
    }
    let key_at = if kind == 3 { REC_KEY } else { OP_KEY };
    verify_signature(
        &d[key_at..key_at + KEY_LEN],
        action,
        &input[ACTION_LEN..ACTION_LEN + SIG_LEN],
    )?;
    if d[PENDING] == 1 && kind != 4 {
        return Err(err(VaultError::RecoveryPending));
    }
    if kind == 1 {
        if action[165..197] != [0u8; 32] {
            return Err(err(VaultError::InvalidFields));
        }
        let destination = next_account_info(iter)?;
        check_writable(destination)?;
        if action[125..157] == [0u8; 32]
            || &action[125..157] != destination.key.as_ref()
            || destination.key == vault.key
        {
            return Err(err(VaultError::InvalidFields));
        }
        let amount = read64(action, 157);
        let reserve = Rent::get()?.minimum_balance(STATE_LEN);
        let remaining = vault
            .lamports()
            .checked_sub(amount)
            .ok_or(err(VaultError::InvalidAmount))?;
        let received = destination
            .lamports()
            .checked_add(amount)
            .ok_or(err(VaultError::InvalidAmount))?;
        if amount == 0 || remaining < reserve {
            return Err(err(VaultError::InvalidAmount));
        }
        drop(d);
        **vault.try_borrow_mut_lamports()? = remaining;
        **destination.try_borrow_mut_lamports()? = received;
        put64(&mut vault.try_borrow_mut_data()?, 109, next_nonce);
        return Ok(());
    }
    if action[125..165] != [0u8; 40] {
        return Err(err(VaultError::InvalidFields));
    }
    if kind == 4 {
        if action[165..197] != [0u8; 32] {
            return Err(err(VaultError::InvalidFields));
        }
        if d[PENDING] != 1 {
            return Err(err(VaultError::NoRecovery));
        }
        drop(d);
        let mut d = vault.try_borrow_mut_data()?;
        d[PENDING..].fill(0);
        put64(&mut d, 109, next_nonce);
        return Ok(());
    }
    let next_key = &input[ACTION_LEN + SIG_LEN..ACTION_LEN + SIG_LEN + KEY_LEN];
    if hashv(&[next_key]).as_ref() != &action[165..197]
        || next_key == &d[OP_KEY..OP_KEY + KEY_LEN]
        || next_key == &d[REC_KEY..REC_KEY + KEY_LEN]
    {
        return Err(err(VaultError::InvalidKey));
    }
    let mut proof_message = Vec::with_capacity(ACTION_LEN + 1);
    proof_message.push(80);
    proof_message.extend_from_slice(action);
    verify_signature(
        next_key,
        &proof_message,
        &input[ACTION_LEN + SIG_LEN + KEY_LEN..],
    )
    .map_err(|_| err(VaultError::InvalidProof))?;
    if kind == 3 {
        let ready = slot
            .checked_add(read64(&d, 117))
            .ok_or(err(VaultError::CounterExhausted))?;
        drop(d);
        let mut d = vault.try_borrow_mut_data()?;
        d[PENDING] = 1;
        put64(&mut d, READY, ready);
        d[NEXT_KEY..].copy_from_slice(next_key);
        put64(&mut d, 109, next_nonce);
    } else {
        let next_version = version
            .checked_add(1)
            .ok_or(err(VaultError::CounterExhausted))?;
        drop(d);
        let mut d = vault.try_borrow_mut_data()?;
        let at = if kind == 2 { OP_KEY } else { REC_KEY };
        d[at..at + KEY_LEN].copy_from_slice(next_key);
        put32(&mut d, 105, next_version);
        put64(&mut d, 109, next_nonce);
    }
    Ok(())
}

fn complete_recovery(program: &Pubkey, accounts: &[AccountInfo]) -> Result<(), ProgramError> {
    let vault = accounts.first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    validate_vault(program, vault)?;
    let slot = Clock::get()?.slot;
    let mut d = vault.try_borrow_mut_data()?;
    if d[PENDING] != 1 {
        return Err(err(VaultError::NoRecovery));
    }
    if slot < read64(&d, READY) {
        return Err(err(VaultError::TooEarly));
    }
    let version = read32(&d, 105)
        .checked_add(1)
        .ok_or(err(VaultError::CounterExhausted))?;
    let nonce = read64(&d, 109)
        .checked_add(1)
        .ok_or(err(VaultError::CounterExhausted))?;
    d.copy_within(NEXT_KEY..STATE_LEN, OP_KEY);
    d[PENDING..].fill(0);
    put32(&mut d, 105, version);
    put64(&mut d, 109, nonce);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn wire_layout_is_stable() {
        assert_eq!(NEXT_KEY + KEY_LEN, STATE_LEN);
        assert_eq!(DOMAIN.len(), 8);
    }
    #[test]
    fn malformed_signature_is_rejected() {
        assert!(verify_signature(&[0; 897], &[0; 197], &[0; 666]).is_err());
    }
    #[test]
    fn browser_signature_is_accepted() {
        let path =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/interop.json");
        let f: serde_json::Value = serde_json::from_slice(
            &std::fs::read(path).expect("Run node scripts/fixtures.mjs first"),
        )
        .unwrap();
        let pk = hex::decode(f["publicKey"].as_str().unwrap()).unwrap();
        let msg = hex::decode(f["message"].as_str().unwrap()).unwrap();
        let sig = hex::decode(f["signature"].as_str().unwrap()).unwrap();
        verify_signature(&pk, &msg, &sig).unwrap();
        let mut changed = msg.clone();
        changed[157] ^= 1;
        assert!(verify_signature(&pk, &changed, &sig).is_err());
    }
}
