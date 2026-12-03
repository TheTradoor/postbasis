use litesvm::{types::TransactionResult, LiteSVM};
use postbasis_vault::STATE_LEN;
use serde_json::{json, Value};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::{v1, VersionedMessage};
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;

fn fixture() -> Value {
    serde_json::from_slice(
        &std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../tests/fixtures/native.json"
        ))
        .unwrap(),
    )
    .unwrap()
}
fn bytes(f: &Value, name: &str) -> Vec<u8> {
    hex::decode(f[name].as_str().unwrap()).unwrap()
}
fn address(f: &Value, name: &str) -> Pubkey {
    Pubkey::new_from_array(bytes(f, name).try_into().unwrap())
}
fn instruction(f: &Value, name: &str) -> Vec<u8> {
    hex::decode(f["instructions"][name].as_str().unwrap()).unwrap()
}
fn send(svm: &mut LiteSVM, payer: &Keypair, ix: Instruction) -> (TransactionResult, usize) {
    let config = v1::TransactionConfig::empty()
        .with_compute_unit_limit(1_400_000)
        .with_loaded_accounts_data_size_limit(64 * 1024 * 1024)
        .with_heap_size(256 * 1024);
    let message = v1::Message::try_compile_with_config(
        &payer.pubkey(),
        &[ix],
        svm.latest_blockhash(),
        config,
    )
    .unwrap();
    let tx = VersionedTransaction::try_new(VersionedMessage::V1(message), &[payer]).unwrap();
    let encoded = wincode::serialize(&tx).unwrap();
    assert!(encoded.len() <= 4096, "V1 transaction exceeds 4096 bytes");
    (svm.send_transaction(tx), encoded.len())
}
fn vault_ix(f: &Value, data: Vec<u8>) -> Instruction {
    Instruction {
        program_id: address(f, "program"),
        accounts: vec![
            AccountMeta::new(address(f, "vault"), false),
            AccountMeta::new(address(f, "destination"), false),
        ],
        data,
    }
}
fn init_ix(f: &Value, payer: &Keypair) -> Instruction {
    Instruction {
        program_id: address(f, "program"),
        accounts: vec![
            AccountMeta::new(payer.pubkey(), true),
            AccountMeta::new(address(f, "vault"), false),
            AccountMeta::new_readonly(solana_system_interface::program::ID, false),
        ],
        data: instruction(f, "initialize"),
    }
}
fn blank(f: &Value, prefund: bool) -> (LiteSVM, Keypair) {
    let mut svm = LiteSVM::new().with_transaction_history(0);
    let payer = Keypair::new_from_array([8; 32]);
    assert_eq!(payer.pubkey(), address(f, "creator"));
    svm.airdrop(&payer.pubkey(), 100_000_000_000).unwrap();
    let mut clock = svm.get_sysvar::<Clock>();
    clock.slot = 1000;
    svm.set_sysvar(&clock);
    svm.add_program_from_file(
        address(f, "program"),
        concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../target/deploy/postbasis_vault.so"
        ),
    )
    .unwrap();
    if prefund {
        svm.set_account(
            address(f, "vault"),
            Account {
                lamports: 1_000_000,
                data: vec![],
                owner: solana_system_interface::program::ID,
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
    }
    (svm, payer)
}
fn setup(f: &Value, prefund: bool) -> (LiteSVM, Keypair, u64, usize) {
    let (mut svm, payer) = blank(f, prefund);
    let (result, size) = send(&mut svm, &payer, init_ix(f, &payer));
    let meta = result.expect("Native initialization must succeed");
    let mut account = svm.get_account(&address(f, "vault")).unwrap();
    assert_eq!(account.data.len(), STATE_LEN);
    account.lamports += 10_000_000_000;
    svm.set_account(address(f, "vault"), account).unwrap();
    svm.set_account(
        address(f, "destination"),
        Account {
            lamports: 1_000_000,
            data: vec![],
            owner: solana_system_interface::program::ID,
            executable: false,
            rent_epoch: 0,
        },
    )
    .unwrap();
    (svm, payer, meta.compute_units_consumed, size)
}
fn unchanged(svm: &LiteSVM, f: &Value, before: &Account) {
    let after = svm.get_account(&address(f, "vault")).unwrap();
    assert_eq!(after.data, before.data);
    assert_eq!(after.lamports, before.lamports);
}

#[test]
fn compiled_sbf_regression_suite() {
    let f = fixture();
    let mut records = vec![];
    let (mut svm, payer, init_cu, init_size) = setup(&f, false);
    records.push(json!({"name":"Initialize with two key possession proofs","passed":true,"computeUnits":init_cu,"transactionBytes":init_size}));
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, size) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, "transfer")));
    let meta = r.unwrap();
    let after = svm.get_account(&address(&f, "vault")).unwrap();
    assert_eq!(before.lamports - after.lamports, 250_000_000);
    assert_eq!(
        u64::from_le_bytes(after.data[109..117].try_into().unwrap()),
        1
    );
    records.push(json!({"name":"Authorized SOL withdrawal","passed":true,"computeUnits":meta.compute_units_consumed,"transactionBytes":size}));
    let (r, _) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, "transfer")));
    assert!(r.is_err());
    unchanged(&svm, &f, &after);
    records.push(json!({"name":"Replayed approval rejected by the program","passed":true}));
    for (label, offset) in [
        ("Changed domain", 1),
        ("Changed cluster", 9),
        ("Changed program", 41),
        ("Changed vault", 73),
        ("Changed configuration", 105),
        ("Changed nonce", 109),
        ("Changed expiry", 117),
        ("Changed recipient", 126),
        ("Changed amount", 158),
        ("Changed signature", 210),
    ] {
        let (mut svm, payer, _, _) = setup(&f, false);
        let before = svm.get_account(&address(&f, "vault")).unwrap();
        let mut data = instruction(&f, "transfer");
        data[offset] ^= 1;
        let (r, _) = send(&mut svm, &payer, vault_ix(&f, data));
        assert!(r.is_err(), "{label}");
        unchanged(&svm, &f, &before);
        records.push(json!({"name":label,"passed":true}));
    }
    for (label, name) in [
        ("Zero amount", "zeroAmount"),
        ("Insufficient funds / rent reserve", "excessiveAmount"),
        ("Self transfer", "selfTransfer"),
        ("Unexpected committed field", "unknownField"),
        ("Classical-only authorization", "classicalOnly"),
    ] {
        let (mut svm, payer, _, _) = setup(&f, false);
        let before = svm.get_account(&address(&f, "vault")).unwrap();
        let (r, _) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, name)));
        assert!(r.is_err(), "{label}");
        unchanged(&svm, &f, &before);
        records.push(json!({"name":label,"passed":true}));
    }
    let (mut svm, payer, _, _) = setup(&f, false);
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, _) = send(&mut svm, &payer, init_ix(&f, &payer));
    assert!(r.is_err());
    unchanged(&svm, &f, &before);
    records.push(json!({"name":"Reinitialization rejected","passed":true}));
    let _ = setup(&f, true);
    records.push(json!({"name":"Prefunded PDA initialization succeeds","passed":true}));
    let (mut svm, payer) = blank(&f, true);
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let mut ix = init_ix(&f, &payer);
    ix.data = instruction(&f, "substitutedInitialize");
    let (r, _) = send(&mut svm, &payer, ix);
    assert_eq!(
        format!("{:?}", r.unwrap_err().err),
        "InstructionError(0, Custom(2))"
    );
    unchanged(&svm, &f, &before);
    records.push(json!({"name":"Substituted initial PQ owners cannot claim intended prefunded PDA","passed":true}));
    for (label, name, code) in [
        (
            "Full-sized counterfeit Falcon signature",
            "paddedForgery",
            6,
        ),
        ("Invalid replacement possession proof", "badProof", 13),
        ("Wrong replacement-key commitment", "badCommitment", 7),
        ("Rent reserve cannot be spent", "rentViolation", 12),
    ] {
        let (mut svm, payer, _, _) = setup(&f, false);
        let before = svm.get_account(&address(&f, "vault")).unwrap();
        let (r, _) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, name)));
        assert_eq!(
            format!("{:?}", r.unwrap_err().err),
            format!("InstructionError(0, Custom({code}))"),
            "{label}"
        );
        unchanged(&svm, &f, &before);
        records.push(json!({"name":label,"passed":true}));
    }
    let (mut svm, payer, _, _) = setup(&f, false);
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "exactAvailable")),
    );
    r.unwrap();
    assert_eq!(
        svm.get_account(&address(&f, "vault")).unwrap().lamports,
        svm.get_sysvar::<solana_rent::Rent>()
            .minimum_balance(STATE_LEN)
    );
    records.push(json!({"name":"Exact available balance preserves rent reserve","passed":true}));
    let (mut svm, payer, _, _) = setup(&f, false);
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let mut clock = svm.get_sysvar::<Clock>();
    clock.slot = 1151;
    svm.set_sysvar(&clock);
    let (r, _) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, "transfer")));
    assert_eq!(
        format!("{:?}", r.unwrap_err().err),
        "InstructionError(0, Custom(5))"
    );
    unchanged(&svm, &f, &before);
    records.push(
        json!({"name":"Untampered signed action expires after Clock advances","passed":true}),
    );
    for (index, label) in [(0, "Read-only vault"), (1, "Read-only destination")] {
        let (mut svm, payer, _, _) = setup(&f, false);
        let before = svm.get_account(&address(&f, "vault")).unwrap();
        let mut ix = vault_ix(&f, instruction(&f, "transfer"));
        ix.accounts[index].is_writable = false;
        let (r, _) = send(&mut svm, &payer, ix);
        assert!(r.is_err());
        unchanged(&svm, &f, &before);
        records.push(json!({"name":label,"passed":true}));
    }
    for (label, owner_change) in [
        ("Wrong vault owner", true),
        ("Corrupted PDA commitment", false),
    ] {
        let (mut svm, payer, _, _) = setup(&f, false);
        let mut before = svm.get_account(&address(&f, "vault")).unwrap();
        if owner_change {
            before.owner = Pubkey::new_from_array([90; 32]);
        } else {
            before.data[72] ^= 1;
        }
        svm.set_account(address(&f, "vault"), before.clone())
            .unwrap();
        let (r, _) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, "transfer")));
        assert!(r.is_err());
        unchanged(&svm, &f, &before);
        records.push(json!({"name":label,"passed":true}));
    }
    let (mut svm, payer, _, _) = setup(&f, false);
    let (r, size) = send(&mut svm, &payer, vault_ix(&f, instruction(&f, "rotate")));
    let meta = r.unwrap();
    records.push(json!({"name":"Operator rotation with possession proof","passed":true,"computeUnits":meta.compute_units_consumed,"transactionBytes":size}));
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "retiredOperator")),
    );
    assert!(r.is_err());
    unchanged(&svm, &f, &before);
    records.push(json!({"name":"Retired operator rejected","passed":true}));
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "postRotate")),
    );
    r.unwrap();
    records.push(json!({"name":"Replacement operator can withdraw","passed":true}));
    let (mut svm, payer, _, _) = setup(&f, false);
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "rotateRecovery")),
    );
    r.unwrap();
    records.push(json!({"name":"Recovery key rotation","passed":true}));
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "retiredRecovery")),
    );
    assert_eq!(
        format!("{:?}", r.unwrap_err().err),
        "InstructionError(0, Custom(6))"
    );
    unchanged(&svm, &f, &before);
    records.push(json!({"name":"Retired recovery key rejected","passed":true}));
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "replacementRecovery")),
    );
    r.unwrap();
    records.push(json!({"name":"Replacement recovery key accepted","passed":true}));
    let (mut svm, payer, _, _) = setup(&f, false);
    let (r, size) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "beginRecovery")),
    );
    let meta = r.unwrap();
    records.push(json!({"name":"Recovery initiation","passed":true,"computeUnits":meta.compute_units_consumed,"transactionBytes":size}));
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "pendingTransfer")),
    );
    assert_eq!(
        format!("{:?}", r.unwrap_err().err),
        "InstructionError(0, Custom(8))"
    );
    unchanged(&svm, &f, &before);
    records.push(
        json!({"name":"Valid operator withdrawal frozen during pending recovery","passed":true}),
    );
    let before = svm.get_account(&address(&f, "vault")).unwrap();
    let (r, _) = send(&mut svm, &payer, vault_ix(&f, vec![2]));
    assert!(r.is_err());
    unchanged(&svm, &f, &before);
    records.push(json!({"name":"Early recovery blocked","passed":true}));
    let mut clock = svm.get_sysvar::<Clock>();
    clock.slot = 1100;
    svm.set_sysvar(&clock);
    let (r, size) = send(&mut svm, &payer, vault_ix(&f, vec![2]));
    let meta = r.unwrap();
    records.push(json!({"name":"Delayed permissionless finalization","passed":true,"computeUnits":meta.compute_units_consumed,"transactionBytes":size}));
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "postRecovery")),
    );
    r.unwrap();
    records.push(json!({"name":"Recovered operator can withdraw","passed":true}));
    let (mut svm, payer, _, _) = setup(&f, false);
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "beginRecovery")),
    );
    r.unwrap();
    let (r, _) = send(
        &mut svm,
        &payer,
        vault_ix(&f, instruction(&f, "cancelRecovery")),
    );
    r.unwrap();
    let (r, _) = send(&mut svm, &payer, vault_ix(&f, vec![2]));
    assert!(r.is_err());
    records.push(json!({"name":"Operator cancels pending recovery","passed":true}));
    let binary = std::fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../target/deploy/postbasis_vault.so"
    ))
    .unwrap();
    let report = json!({"release":"0.1.1","scope":"Compiled SBPF v3 ELF executed in LiteSVM 0.18.2; V1 transaction envelopes serialized and checked at <=4096 bytes","notCovered":["Public devnet or mainnet deployment","Independent security audit","Formal verification","Production wallet and hardware integration"],"binarySha256":hex::encode(solana_sha256_hasher::hashv(&[&binary]).to_bytes()),"binaryBytes":binary.len(),"passed":records.len(),"total":records.len(),"tests":records});
    std::fs::create_dir_all(concat!(env!("CARGO_MANIFEST_DIR"), "/../public/evidence")).unwrap();
    std::fs::write(
        concat!(env!("CARGO_MANIFEST_DIR"), "/../public/evidence/svm.json"),
        serde_json::to_string_pretty(&report).unwrap(),
    )
    .unwrap();
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
