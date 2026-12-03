//! Consume the exact bytes built and signed by src/devnet.mjs, without re-encoding.
use litesvm::LiteSVM;
use solana_account::Account;
use solana_clock::Clock;
use solana_pubkey::Pubkey;
use solana_transaction::versioned::VersionedTransaction;
use std::str::FromStr;

#[test]
fn typescript_v1_envelopes_execute_in_the_compiled_program() {
    let fixture: serde_json::Value = serde_json::from_slice(&std::fs::read(concat!(env!("CARGO_MANIFEST_DIR"), "/../tests/fixtures/transport.json")).expect("Run node scripts/transport-fixtures.mjs")).unwrap();
    let key = |name: &str| Pubkey::from_str(fixture[name].as_str().unwrap()).unwrap();
    // Only blockhash lifetime is bypassed, because the fixture is deliberately timeless.
    // Ed25519 signatures, V1 parsing, Falcon proofs and the SBF program execute normally.
    let mut svm = LiteSVM::new().with_blockhash_check(false);
    svm.airdrop(&key("payer"), 100_000_000_000).unwrap();
    svm.set_account(key("recipient"), Account { lamports: 1_000_000, data: vec![], owner: solana_system_interface::program::ID, executable: false, rent_epoch: 0 }).unwrap();
    let mut clock = svm.get_sysvar::<Clock>(); clock.slot = 1000; svm.set_sysvar(&clock);
    svm.add_program_from_file(key("program"), concat!(env!("CARGO_MANIFEST_DIR"), "/../target/deploy/postbasis_vault.so")).unwrap();
    for entry in fixture["transactions"].as_array().unwrap() {
        let wire = hex::decode(entry["hex"].as_str().unwrap()).unwrap();
        assert!(wire.len() <= 4096);
        let transaction: VersionedTransaction = wincode::deserialize(&wire).unwrap();
        let result = svm.send_transaction(transaction);
        assert!(result.is_ok(), "{}: {:?}", entry["name"], result);
    }
    let state = svm.get_account(&key("vault")).unwrap();
    assert_eq!(state.data.len(), postbasis_vault::STATE_LEN);
    assert_eq!(u64::from_le_bytes(state.data[109..117].try_into().unwrap()), 1);
}
