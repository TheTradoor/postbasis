//! Executes the Lean transfer adapter against accounts initialized by the
//! unchanged Rust V1 program. No production program is replaced or upgraded.
use litesvm::{types::TransactionResult, LiteSVM};
use serde_json::{json, Value};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::{v1, VersionedMessage};
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use std::{fs, path::PathBuf};

const MAX_CU: u32 = 1_400_000;
const SCRATCH: usize = 8704;
fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf()
}
fn transfer_binary() -> PathBuf {
    root().join(
        std::env::var("POSTBASIS_TRANSFER_ELF")
            .unwrap_or_else(|_| "public/downloads/postbasis_lean_transfer.so".into()),
    )
}
fn bytes(v: &Value) -> Vec<u8> {
    hex::decode(v.as_str().unwrap()).unwrap()
}
fn key(v: &Value) -> Pubkey {
    Pubkey::new_from_array(bytes(v).try_into().unwrap())
}
fn read64(b: &[u8], p: usize) -> u64 {
    u64::from_le_bytes(b[p..p + 8].try_into().unwrap())
}
fn put64(b: &mut [u8], p: usize, v: u64) {
    b[p..p + 8].copy_from_slice(&v.to_le_bytes());
}

fn send(svm: &mut LiteSVM, ixs: &[Instruction], limit: u32) -> (TransactionResult, usize) {
    let payer = Keypair::new_from_array([8; 32]);
    let config = v1::TransactionConfig::empty()
        .with_compute_unit_limit(limit)
        .with_loaded_accounts_data_size_limit(64 * 1024 * 1024)
        .with_heap_size(32 * 1024);
    let m =
        v1::Message::try_compile_with_config(&payer.pubkey(), ixs, svm.latest_blockhash(), config)
            .unwrap();
    let tx = VersionedTransaction::try_new(VersionedMessage::V1(m), &[&payer]).unwrap();
    let size = wincode::serialize(&tx).unwrap().len();
    assert!(size <= 4096, "V1 transport limit: {size}");
    (svm.send_transaction(tx), size)
}

struct Harness {
    f: Value,
    rust: LiteSVM,
    lean: LiteSVM,
    scratch: Pubkey,
}
impl Harness {
    fn new() -> Self {
        let f: Value =
            serde_json::from_slice(&fs::read(root().join("tests/fixtures/native.json")).unwrap())
                .unwrap();
        let payer = Keypair::new_from_array([8; 32]);
        let program = key(&f["program"]);
        let vault = key(&f["vault"]);
        let scratch = Pubkey::new_from_array([23; 32]);
        let mut rust = LiteSVM::new().with_transaction_history(0);
        rust.airdrop(&payer.pubkey(), 100_000_000_000).unwrap();
        let mut clock = rust.get_sysvar::<Clock>();
        clock.slot = 1000;
        rust.set_sysvar(&clock);
        rust.add_program_from_file(program, root().join("public/downloads/postbasis_vault.so"))
            .unwrap();
        let init = Instruction {
            program_id: program,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new(vault, false),
                AccountMeta::new_readonly(solana_system_interface::program::ID, false),
            ],
            data: bytes(&f["instructions"]["initialize"]),
        };
        // Rust initialization uses its own heap, while the Lean transfer below
        // is checked with the default 32 KiB and reports zero allocation.
        let config = v1::TransactionConfig::empty()
            .with_compute_unit_limit(MAX_CU)
            .with_loaded_accounts_data_size_limit(64 * 1024 * 1024)
            .with_heap_size(256 * 1024);
        let m = v1::Message::try_compile_with_config(
            &payer.pubkey(),
            &[init],
            rust.latest_blockhash(),
            config,
        )
        .unwrap();
        let tx = VersionedTransaction::try_new(VersionedMessage::V1(m), &[&payer]).unwrap();
        rust.send_transaction(tx).unwrap();
        let mut state = rust.get_account(&vault).unwrap();
        state.lamports += 1_000_000_000;
        rust.set_account(vault, state).unwrap();
        rust.set_account(
            key(&f["destination"]),
            Account {
                lamports: 10_000_000,
                data: vec![],
                owner: solana_system_interface::program::ID,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        rust.set_account(
            scratch,
            Account {
                lamports: rust.minimum_balance_for_rent_exemption(SCRATCH),
                data: vec![0xa5; SCRATCH],
                owner: program,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        let mut lean = rust.clone();
        lean.add_program_from_file(program, transfer_binary())
            .unwrap();
        Self {
            f,
            rust,
            lean,
            scratch,
        }
    }
    fn ix(&self, name: &str, lean: bool) -> Instruction {
        let mut accounts = vec![
            AccountMeta::new(key(&self.f["vault"]), false),
            AccountMeta::new(key(&self.f["destination"]), false),
        ];
        if lean {
            accounts.extend([
                AccountMeta::new(self.scratch, false),
                AccountMeta::new_readonly(solana_system_interface::program::ID, false),
            ]);
        }
        Instruction {
            program_id: key(&self.f["program"]),
            accounts,
            data: bytes(&self.f["instructions"][name]),
        }
    }
}

fn edit(svm: &mut LiteSVM, key: Pubkey, change: impl FnOnce(&mut Account)) {
    let mut account = svm.get_account(&key).unwrap();
    change(&mut account);
    svm.set_account(key, account).unwrap();
}

fn check_case(
    h: &Harness,
    rows: &mut Vec<Value>,
    id: &str,
    instruction: &str,
    accepted: bool,
    compare_rust: bool,
    change: impl Fn(&mut LiteSVM, &mut Instruction, bool),
) {
    let mut states = Vec::new();
    for lean in if compare_rust {
        vec![false, true]
    } else {
        vec![true]
    } {
        let mut svm = if lean { h.lean.clone() } else { h.rust.clone() };
        let mut ix = h.ix(instruction, lean);
        change(&mut svm, &mut ix, lean);
        let mut watched = vec![key(&h.f["vault"]), key(&h.f["destination"]), h.scratch];
        watched.extend(ix.accounts.iter().map(|m| m.pubkey));
        watched.sort();
        watched.dedup();
        let before: Vec<_> = watched.iter().map(|k| (*k, svm.get_account(k))).collect();
        let (r, size) = send(&mut svm, &[ix.clone()], MAX_CU);
        assert_eq!(r.is_ok(), accepted, "{id}, lean={lean}: {r:?}");
        if accepted {
            let vault = ix.accounts[0].pubkey;
            let destination = ix.accounts[1].pubkey;
            let amount = read64(&ix.data, 158);
            for (k, old) in &before {
                let mut expected = old.clone().unwrap();
                if *k == vault {
                    expected.lamports -= amount;
                    let next = read64(&expected.data, 109) + 1;
                    put64(&mut expected.data, 109, next);
                } else if *k == destination {
                    expected.lamports += amount;
                }
                if lean && *k == h.scratch {
                    // Scratch is public workspace. Its owner, balance and size
                    // cannot change; the verifier is allowed to overwrite bytes.
                    let actual = svm.get_account(k).unwrap();
                    expected.data = actual.data.clone();
                    assert_eq!(actual.data.len(), SCRATCH);
                }
                assert_eq!(svm.get_account(k), Some(expected), "{id}: account {k}");
            }
        } else {
            // The transaction fee payer is intentionally excluded. Runtime
            // failures still charge its fee; custody and scratch must roll back.
            for (k, old) in &before {
                assert_eq!(svm.get_account(k), *old, "{id}: rollback {k}");
            }
        }
        let (cu, error) = match r {
            Ok(m) => (m.compute_units_consumed, None),
            Err(e) => (e.meta.compute_units_consumed, Some(format!("{:?}", e.err))),
        };
        if lean && accepted {
            assert!(
                cu <= 700_000,
                "{id}: complete transfer budget regression: {cu}"
            );
        }
        let transition = if accepted {
            let vault = ix.accounts[0].pubkey;
            let destination = ix.accounts[1].pubkey;
            let old = before
                .iter()
                .find(|(k, _)| *k == vault)
                .unwrap()
                .1
                .as_ref()
                .unwrap();
            let old_dest = before
                .iter()
                .find(|(k, _)| *k == destination)
                .unwrap()
                .1
                .as_ref()
                .unwrap();
            let new = svm.get_account(&vault).unwrap();
            let new_dest = svm.get_account(&destination).unwrap();
            Some(
                json!({"vault":vault.to_string(),"recipient":destination.to_string(),
                "vaultLamportsBefore":old.lamports.to_string(),"vaultLamportsAfter":new.lamports.to_string(),
                "recipientLamportsBefore":old_dest.lamports.to_string(),"recipientLamportsAfter":new_dest.lamports.to_string(),
                "nonceBefore":read64(&old.data,109).to_string(),"nonceAfter":read64(&new.data,109).to_string()}),
            )
        } else {
            None
        };
        rows.push(json!({"id":id,"implementation":if lean{"Lean"}else{"Rust V1"},"accepted":accepted,"computeUnits":cu,"transactionBytes":size,"error":error,"transition":transition}));
        states.push((
            svm.get_account(&key(&h.f["vault"])),
            svm.get_account(&key(&h.f["destination"])),
        ));
    }
    if compare_rust {
        assert_eq!(states[0], states[1], "{id}: Rust/Lean state mismatch");
    }
}

#[test]
fn complete_transfer_uses_runtime_authority_and_state() {
    let h = Harness::new();
    let mut rows = Vec::new();
    for name in [
        "transfer",
        "zeroAmount",
        "excessiveAmount",
        "selfTransfer",
        "unknownField",
        "classicalOnly",
        "paddedForgery",
    ] {
        check_case(
            &h,
            &mut rows,
            name,
            name,
            name == "transfer",
            true,
            |_, _, _| {},
        );
    }
    for offset in 0..197 {
        check_case(
            &h,
            &mut rows,
            &format!("changed-action-byte-{offset}"),
            "transfer",
            false,
            true,
            |_, ix, _| {
                ix.data[1 + offset] ^= 1;
            },
        );
    }
    for offset in [0, 1, 39, 40, 41, 100, 300, 664, 665] {
        check_case(
            &h,
            &mut rows,
            &format!("changed-signature-byte-{offset}"),
            "transfer",
            false,
            true,
            |_, ix, _| {
                ix.data[198 + offset] ^= 1;
            },
        );
    }
    for size in [0, 1, 196, 197, 198, 863, 865] {
        check_case(
            &h,
            &mut rows,
            &format!("envelope-size-{size}"),
            "transfer",
            false,
            true,
            |_, ix, _| {
                ix.data.resize(size, 0);
            },
        );
    }
    for opcode in [0, 2, 3, 255] {
        check_case(
            &h,
            &mut rows,
            &format!("outer-opcode-{opcode}"),
            "transfer",
            false,
            true,
            |_, ix, _| ix.data[0] = opcode,
        );
    }
    for (id, offset) in [
        ("magic", 0),
        ("creator", 40),
        ("commitment", 72),
        ("bump", 104),
    ] {
        check_case(
            &h,
            &mut rows,
            &format!("invalid-state-{id}"),
            "transfer",
            false,
            true,
            |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| a.data[offset] ^= 1),
        );
    }
    for size in [0, 2824, 2826] {
        check_case(
            &h,
            &mut rows,
            &format!("state-size-{size}"),
            "transfer",
            false,
            true,
            |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| a.data.resize(size, 0)),
        );
    }
    check_case(
        &h,
        &mut rows,
        "foreign-vault-owner",
        "transfer",
        false,
        true,
        |s, ix, _| {
            edit(s, ix.accounts[0].pubkey, |a| {
                a.owner = Pubkey::new_from_array([45; 32])
            })
        },
    );
    check_case(
        &h,
        &mut rows,
        "substituted-vault-account",
        "transfer",
        false,
        true,
        |s, ix, _| {
            let a = s.get_account(&ix.accounts[0].pubkey).unwrap();
            ix.accounts[0].pubkey = Pubkey::new_from_array([46; 32]);
            s.set_account(ix.accounts[0].pubkey, a).unwrap();
        },
    );
    for pending in [1, 2, 255] {
        check_case(
            &h,
            &mut rows,
            &format!("pending-recovery-{pending}"),
            "transfer",
            false,
            true,
            |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| a.data[1919] = pending),
        );
    }
    for nonce in [1, u64::MAX] {
        check_case(
            &h,
            &mut rows,
            &format!("state-nonce-{nonce}"),
            "transfer",
            false,
            true,
            |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| put64(&mut a.data, 109, nonce)),
        );
    }
    for version in [0u32, 2, u32::MAX] {
        check_case(
            &h,
            &mut rows,
            &format!("state-version-{version}"),
            "transfer",
            false,
            true,
            |s, ix, _| {
                edit(s, ix.accounts[0].pubkey, |a| {
                    a.data[105..109].copy_from_slice(&version.to_le_bytes())
                })
            },
        );
    }
    check_case(
        &h,
        &mut rows,
        "recovery-key-cannot-spend",
        "transfer",
        false,
        true,
        |s, ix, _| {
            edit(s, ix.accounts[0].pubkey, |a| {
                let recovery = a.data[1022..1919].to_vec();
                a.data[125..1022].copy_from_slice(&recovery);
            })
        },
    );
    check_case(
        &h,
        &mut rows,
        "malformed-current-key",
        "transfer",
        false,
        true,
        |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| a.data[125] = 0),
    );
    check_case(
        &h,
        &mut rows,
        "scratch-forged-acceptance",
        "transfer",
        false,
        false,
        |s, ix, _| {
            edit(s, h.scratch, |a| put64(&mut a.data, 0, 1));
            ix.data[198 + 40] ^= 1;
        },
    );
    for (slot, accepted) in [(999, false), (1000, true), (1150, true), (1151, false)] {
        check_case(
            &h,
            &mut rows,
            &format!("runtime-slot-{slot}"),
            "transfer",
            accepted,
            true,
            |s, _, _| {
                let mut clock = s.get_sysvar::<Clock>();
                clock.slot = slot;
                s.set_sysvar(&clock);
            },
        );
    }
    for (id, delta, accepted) in [
        ("below-rent", -1i64, false),
        ("rent-only", 0, false),
        ("short-one-lamport", 249_999_999, false),
        ("exact-spendable", 250_000_000, true),
    ] {
        check_case(&h, &mut rows, id, "transfer", accepted, true, |s, ix, _| {
            let balance = (s.minimum_balance_for_rent_exemption(2825) as i64 + delta) as u64;
            edit(s, ix.accounts[0].pubkey, |a| a.lamports = balance);
        });
    }
    check_case(
        &h,
        &mut rows,
        "recipient-overflow",
        "transfer",
        false,
        true,
        |s, ix, _| {
            edit(s, ix.accounts[1].pubkey, |a| {
                a.lamports = u64::MAX - 249_999_999
            })
        },
    );
    for account in 0..3 {
        check_case(
            &h,
            &mut rows,
            &format!("read-only-account-{account}"),
            "transfer",
            false,
            account < 2,
            |_, ix, _| ix.accounts[account].is_writable = false,
        );
    }
    for count in [0, 1, 2, 3, 5] {
        check_case(
            &h,
            &mut rows,
            &format!("account-count-{count}"),
            "transfer",
            false,
            false,
            |_, ix, _| {
                if count < 4 {
                    ix.accounts.truncate(count);
                } else {
                    ix.accounts
                        .push(AccountMeta::new_readonly(key(&h.f["program"]), false));
                }
            },
        );
    }
    for i in 0..4 {
        for j in i + 1..4 {
            check_case(
                &h,
                &mut rows,
                &format!("aliased-accounts-{i}-{j}"),
                "transfer",
                false,
                false,
                |_, ix, _| ix.accounts[j].pubkey = ix.accounts[i].pubkey,
            );
        }
    }
    for size in [0, SCRATCH - 1, SCRATCH + 1] {
        check_case(
            &h,
            &mut rows,
            &format!("scratch-size-{size}"),
            "transfer",
            false,
            false,
            |s, _, _| edit(s, h.scratch, |a| a.data.resize(size, 0)),
        );
    }
    check_case(
        &h,
        &mut rows,
        "foreign-scratch-owner",
        "transfer",
        false,
        false,
        |s, _, _| {
            edit(s, h.scratch, |a| {
                a.owner = solana_system_interface::program::ID
            })
        },
    );
    check_case(
        &h,
        &mut rows,
        "wrong-system-program",
        "transfer",
        false,
        false,
        |_, ix, _| ix.accounts[3].pubkey = ix.program_id,
    );
    check_case(
        &h,
        &mut rows,
        "zero-recovery-delay",
        "transfer",
        false,
        false,
        |s, ix, _| edit(s, ix.accounts[0].pubkey, |a| put64(&mut a.data, 117, 0)),
    );
    check_case(
        &h,
        &mut rows,
        "pda-digest-on-curve",
        "transfer",
        false,
        true,
        |s, ix, _| {
            let mut a = s.get_account(&ix.accounts[0].pubkey).unwrap();
            let bump = (0..=255)
                .find(|b| {
                    Pubkey::create_program_address(
                        &[b"avenor", &a.data[40..72], &a.data[72..104], &[*b]],
                        &ix.program_id,
                    )
                    .is_err()
                })
                .unwrap();
            a.data[104] = bump;
            let digest = solana_sha256_hasher::hashv(&[
                b"avenor",
                &a.data[40..72],
                &a.data[72..104],
                &[bump],
                ix.program_id.as_ref(),
                b"ProgramDerivedAddress",
            ]);
            let address = Pubkey::new_from_array(digest.to_bytes());
            assert!(address.is_on_curve());
            s.set_account(address, a).unwrap();
            ix.accounts[0].pubkey = address;
        },
    );
    for threshold in [1.0f64, 2.0] {
        check_case(
            &h,
            &mut rows,
            &format!("rent-threshold-{threshold}"),
            "transfer",
            true,
            true,
            |s, _, _| {
                let mut rent = s.get_sysvar::<solana_rent::Rent>();
                #[allow(deprecated)]
                {
                    rent.exemption_threshold = threshold.to_le_bytes();
                }
                s.set_sysvar(&rent);
            },
        );
    }
    check_case(
        &h,
        &mut rows,
        "unsupported-rent-threshold",
        "transfer",
        false,
        false,
        |s, _, _| {
            let mut rent = s.get_sysvar::<solana_rent::Rent>();
            #[allow(deprecated)]
            {
                rent.exemption_threshold = 1.5f64.to_le_bytes();
            }
            s.set_sysvar(&rent);
        },
    );

    let boundaries: Value = serde_json::from_slice(
        &fs::read(root().join("lean/fixtures/transfer/boundaries.json")).unwrap(),
    )
    .unwrap();
    for b in boundaries["cases"].as_array().unwrap() {
        check_case(
            &h,
            &mut rows,
            &format!("signed-boundary/{}", b["id"].as_str().unwrap()),
            "transfer",
            b["accepted"].as_bool().unwrap(),
            true,
            |s, ix, _| {
                let mut account = s.get_account(&ix.accounts[0].pubkey).unwrap();
                account.data = bytes(&b["state"]);
                account.lamports = s.minimum_balance_for_rent_exemption(2825)
                    + b["spendableBalance"]
                        .as_str()
                        .unwrap()
                        .parse::<u64>()
                        .unwrap();
                ix.accounts[0].pubkey = key(&b["vault"]);
                s.set_account(ix.accounts[0].pubkey, account).unwrap();
                ix.data = bytes(&b["instruction"]);
                let mut clock = s.get_sysvar::<Clock>();
                clock.slot = b["slot"].as_str().unwrap().parse().unwrap();
                s.set_sysvar(&clock);
            },
        );
    }

    // Import state produced by actual V1 lifecycle execution, then run only
    // the Lean transfer. Rotation/recovery themselves remain Rust operations.
    let mut rotated = h.rust.clone();
    send(&mut rotated, &[h.ix("rotate", false)], MAX_CU)
        .0
        .unwrap();
    let mut rotated_lean = rotated.clone();
    rotated_lean
        .add_program_from_file(key(&h.f["program"]), transfer_binary())
        .unwrap();
    let rotated_h = Harness {
        f: h.f.clone(),
        rust: rotated,
        lean: rotated_lean,
        scratch: h.scratch,
    };
    check_case(
        &rotated_h,
        &mut rows,
        "current-rotated-operator",
        "postRotate",
        true,
        true,
        |_, _, _| {},
    );
    check_case(
        &rotated_h,
        &mut rows,
        "retired-operator-rejected",
        "retiredOperator",
        false,
        true,
        |_, _, _| {},
    );
    let mut recovered = h.rust.clone();
    send(&mut recovered, &[h.ix("beginRecovery", false)], MAX_CU)
        .0
        .unwrap();
    let mut pending_lean = recovered.clone();
    pending_lean
        .add_program_from_file(key(&h.f["program"]), transfer_binary())
        .unwrap();
    let pending_h = Harness {
        f: h.f.clone(),
        rust: recovered.clone(),
        lean: pending_lean,
        scratch: h.scratch,
    };
    check_case(
        &pending_h,
        &mut rows,
        "authenticated-pending-recovery",
        "pendingTransfer",
        false,
        true,
        |_, _, _| {},
    );
    let mut clock = recovered.get_sysvar::<Clock>();
    clock.slot = 1100;
    recovered.set_sysvar(&clock);
    let mut complete = h.ix("transfer", false);
    complete.data = vec![2];
    send(&mut recovered, &[complete], MAX_CU).0.unwrap();
    let mut recovered_lean = recovered.clone();
    recovered_lean
        .add_program_from_file(key(&h.f["program"]), transfer_binary())
        .unwrap();
    let recovered_h = Harness {
        f: h.f.clone(),
        rust: recovered,
        lean: recovered_lean,
        scratch: h.scratch,
    };
    check_case(
        &recovered_h,
        &mut rows,
        "current-recovered-operator",
        "postRecovery",
        true,
        true,
        |_, _, _| {},
    );
    check_case(
        &recovered_h,
        &mut rows,
        "pre-recovery-approval-rejected",
        "transfer",
        false,
        true,
        |_, _, _| {},
    );

    for (id, replay, limit) in [
        ("transaction-rollback", true, MAX_CU),
        ("compute-exhaustion", false, 100_000),
    ] {
        let mut svm = h.lean.clone();
        let ix = h.ix("transfer", true);
        let keys = [key(&h.f["vault"]), key(&h.f["destination"]), h.scratch];
        let before: Vec<_> = keys.iter().map(|k| svm.get_account(k)).collect();
        let ixs = if replay {
            vec![ix.clone(), ix]
        } else {
            vec![ix]
        };
        let (r, size) = send(&mut svm, &ixs, limit);
        let e = r.expect_err(id);
        assert_eq!(
            keys.iter().map(|k| svm.get_account(k)).collect::<Vec<_>>(),
            before,
            "{id}"
        );
        if replay {
            assert!(
                format!("{:?}", e.err).contains("InstructionError(1, Custom(4))"),
                "{e:?}"
            );
        }
        rows.push(json!({"id":id,"implementation":"Lean","accepted":false,"computeUnits":e.meta.compute_units_consumed,"transactionBytes":size,"error":format!("{:?}",e.err)}));
    }
    let mut replay = h.lean.clone();
    let ix = h.ix("transfer", true);
    send(&mut replay, &[ix.clone()], MAX_CU).0.unwrap();
    let keys = [key(&h.f["vault"]), key(&h.f["destination"]), h.scratch];
    let before: Vec<_> = keys.iter().map(|k| replay.get_account(k)).collect();
    let (r, size) = send(&mut replay, &[ix], MAX_CU);
    let e = r.expect_err("replay must fail");
    assert_eq!(
        keys.iter()
            .map(|k| replay.get_account(k))
            .collect::<Vec<_>>(),
        before
    );
    assert!(format!("{:?}", e.err).contains("Custom(4)"));
    rows.push(json!({"id":"replay-after-success","implementation":"Lean","accepted":false,"computeUnits":e.meta.compute_units_consumed,"transactionBytes":size,"error":format!("{:?}",e.err)}));

    let lean: Vec<_> = rows
        .iter()
        .filter(|r| r["implementation"] == "Lean")
        .collect();
    let accepted: Vec<_> = lean.iter().filter(|r| r["accepted"] == true).collect();
    let record = json!({"schema":1,"status":"passed","cases":lean.len(),"accepted":accepted.len(),
        "rejected":lean.len()-accepted.len(),"differentialCases":rows.len()-lean.len(),
        "maximumAcceptedComputeUnits":accepted.iter().map(|r|r["computeUnits"].as_u64().unwrap()).max().unwrap(),
        "results":rows});
    fs::write(
        root().join(
            std::env::var("POSTBASIS_TRANSFER_RECORD")
                .unwrap_or_else(|_| "public/evidence/lean-transfer.json".into()),
        ),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "PASS {} transfer cases, {} Rust differential comparisons",
        record["cases"], record["differentialCases"]
    );
}
