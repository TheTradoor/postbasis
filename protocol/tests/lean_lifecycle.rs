//! Local V1 key lifecycle, checked against both the unchanged Rust ELF and
//! public SDK state transitions. The deployed program is never replaced.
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
const CEILING: u64 = 1_200_000;
fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf()
}
fn bytes(v: &Value) -> Vec<u8> {
    hex::decode(v.as_str().unwrap()).unwrap()
}
fn key(v: &Value) -> Pubkey {
    Pubkey::new_from_array(bytes(v).try_into().unwrap())
}
fn n(v: &Value) -> u64 {
    v.as_str().unwrap().parse().unwrap()
}
fn clock(svm: &mut LiteSVM, slot: u64) {
    let mut c = svm.get_sysvar::<Clock>();
    c.slot = slot;
    svm.set_sysvar(&c);
}
fn edit(svm: &mut LiteSVM, k: Pubkey, f: impl FnOnce(&mut Account)) {
    let mut a = svm.get_account(&k).unwrap();
    f(&mut a);
    svm.set_account(k, a).unwrap();
}
fn send(
    svm: &mut LiteSVM,
    instructions: &[Instruction],
    lean: bool,
    limit: u32,
) -> (TransactionResult, usize) {
    let payer = Keypair::new_from_array([8; 32]);
    let cfg = v1::TransactionConfig::empty()
        .with_compute_unit_limit(limit)
        .with_loaded_accounts_data_size_limit(64 * 1024 * 1024)
        .with_heap_size(if lean { 32 * 1024 } else { 256 * 1024 });
    let msg = v1::Message::try_compile_with_config(
        &payer.pubkey(),
        instructions,
        svm.latest_blockhash(),
        cfg,
    )
    .unwrap();
    let tx = VersionedTransaction::try_new(VersionedMessage::V1(msg), &[&payer]).unwrap();
    let size = wincode::serialize(&tx).unwrap().len();
    assert!(size <= 4096, "V1 size {size}");
    (svm.send_transaction(tx), size)
}

struct Harness {
    f: Value,
    rust: LiteSVM,
    lean: LiteSVM,
    vault: Pubkey,
    recipient: Pubkey,
    scratch: Pubkey,
    program: Pubkey,
}
impl Harness {
    fn new() -> Self {
        let f: Value = serde_json::from_slice(
            &fs::read(root().join("lean/fixtures/lifecycle/cases.json")).unwrap(),
        )
        .unwrap();
        let vault = key(&f["vault"]);
        let recipient = key(&f["recipient"]);
        let program = key(&f["program"]);
        let scratch = Pubkey::new_from_array([23; 32]);
        let payer = Keypair::new_from_array([8; 32]);
        let mut rust = LiteSVM::new().with_transaction_history(0);
        rust.airdrop(&payer.pubkey(), 100_000_000_000).unwrap();
        clock(&mut rust, 1000);
        rust.add_program_from_file(program, root().join("public/downloads/postbasis_vault.so"))
            .unwrap();
        let init = Instruction {
            program_id: program,
            accounts: vec![
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new(vault, false),
                AccountMeta::new_readonly(solana_system_interface::program::ID, false),
            ],
            data: bytes(&f["initialize"]),
        };
        send(&mut rust, &[init], false, MAX_CU).0.unwrap();
        assert_eq!(
            rust.get_account(&vault).unwrap().data,
            bytes(&f["baseState"])
        );
        edit(&mut rust, vault, |a| a.lamports += 1_000_000_000);
        rust.set_account(
            recipient,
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
                lamports: rust.minimum_balance_for_rent_exemption(8704),
                data: vec![0xa5; 8704],
                owner: program,
                executable: false,
                rent_epoch: u64::MAX,
            },
        )
        .unwrap();
        let mut lean = rust.clone();
        lean.add_program_from_file(
            program,
            root().join(std::env::var("POSTBASIS_LIFECYCLE_ELF").unwrap_or_else(|_|"public/downloads/postbasis_lean_lifecycle.so".into())),
        )
        .unwrap();
        Self {
            f,
            rust,
            lean,
            vault,
            recipient,
            scratch,
            program,
        }
    }
    fn ix(&self, c: &Value, lean: bool) -> Instruction {
        let mut accounts = vec![AccountMeta::new(self.vault, false)];
        if c["kind"] == "transfer" {
            accounts.push(AccountMeta::new(self.recipient, false));
        }
        if lean {
            accounts.extend([
                AccountMeta::new(self.scratch, false),
                AccountMeta::new_readonly(solana_system_interface::program::ID, false),
            ]);
        }
        Instruction {
            program_id: self.program,
            accounts,
            data: bytes(&c["instruction"]),
        }
    }
    fn at(&self, c: &Value, lean: bool) -> LiteSVM {
        let mut vm = if lean {
            self.lean.clone()
        } else {
            self.rust.clone()
        };
        let data = bytes(&c["beforeState"]);
        let reserve = vm.minimum_balance_for_rent_exemption(2825);
        edit(&mut vm, self.vault, |a| {
            a.data = data;
            a.lamports = reserve + n(&c["beforeBalance"]);
        });
        clock(&mut vm, n(&c["slot"]));
        vm
    }
    fn record(
        &self,
        rows: &mut Vec<Value>,
        id: &str,
        vm: &mut LiteSVM,
        ix: &[Instruction],
        c: &Value,
        lean: bool,
        accepted: bool,
        limit: u32,
    ) {
        let payer = Keypair::new_from_array([8; 32]).pubkey();
        let mut watched = vec![self.vault, self.recipient, self.scratch];
        watched.extend(ix.iter().flat_map(|i| i.accounts.iter().map(|m| m.pubkey)));
        watched.sort();
        watched.dedup();
        watched.retain(|k| *k != payer);
        let before: Vec<_> = watched.iter().map(|k| (*k, vm.get_account(k))).collect();
        let (r, size) = send(vm, ix, lean, limit);
        assert_eq!(r.is_ok(), accepted, "{id}, lean={lean}: {r:?}");
        if !accepted {
            for (k, a) in &before {
                assert_eq!(vm.get_account(k), *a, "{id}: rollback {k}");
            }
        } else {
            let old = before
                .iter()
                .find(|(k, _)| *k == self.vault)
                .unwrap()
                .1
                .as_ref()
                .unwrap();
            let mut expected = old.clone();
            expected.data = bytes(&c["expectedState"]);
            expected.lamports = old.lamports - n(&c["beforeBalance"]) + n(&c["expectedBalance"]);
            assert_eq!(
                vm.get_account(&self.vault),
                Some(expected),
                "{id}: complete V1 state"
            );
            for (k, a) in &before {
                if *k == self.vault {
                    continue;
                }
                let mut expected = a.clone();
                if *k == self.recipient && c["kind"] == "transfer" {
                    expected.as_mut().unwrap().lamports +=
                        n(&c["beforeBalance"]) - n(&c["expectedBalance"]);
                }
                if *k == self.scratch && lean && c["kind"] != "completeRecovery" {
                    expected.as_mut().unwrap().data = vm.get_account(k).unwrap().data;
                }
                assert_eq!(vm.get_account(k), expected, "{id}: unrelated account {k}");
            }
        }
        let (cu, error) = match r {
            Ok(m) => (m.compute_units_consumed, None),
            Err(e) => (e.meta.compute_units_consumed, Some(format!("{:?}", e.err))),
        };
        if lean && accepted {
            assert!(cu <= CEILING, "{id}: lifecycle CU regression {cu}");
        }
        rows.push(json!({"id":id,"implementation":if lean{"Lean"}else{"Rust V1"},"operation":c["kind"],"accepted":accepted,"computeUnits":cu,"transactionBytes":size,"error":error}));
    }
    fn case(
        &self,
        rows: &mut Vec<Value>,
        id: &str,
        c: &Value,
        accepted: bool,
        compare: bool,
        change: impl Fn(&mut LiteSVM, &mut Instruction, bool),
    ) {
        let mut states = vec![];
        for lean in if compare {
            vec![false, true]
        } else {
            vec![true]
        } {
            let mut vm = self.at(c, lean);
            let mut ix = self.ix(c, lean);
            change(&mut vm, &mut ix, lean);
            self.record(rows, id, &mut vm, &[ix], c, lean, accepted, MAX_CU);
            states.push((vm.get_account(&self.vault), vm.get_account(&self.recipient)));
        }
        if compare {
            assert_eq!(states[0], states[1], "{id}: Rust/Lean custody mismatch");
        }
    }
}

#[test]
fn authenticated_lifecycle_matches_rust_and_sdk() {
    let h = Harness::new();
    let mut rows = vec![];
    let cases = h.f["cases"].as_array().unwrap();
    for c in cases {
        h.case(
            &mut rows,
            c["id"].as_str().unwrap(),
            c,
            c["accepted"].as_bool().unwrap(),
            true,
            |_, _, _| {},
        );
    }
    let get = |id: &str| cases.iter().find(|c| c["id"] == id).unwrap();
    // Every signed action byte is bound, including domain, role opcode, key
    // commitment, counters and expiry. Both authority roles are exercised.
    for op in ["rotate", "beginRecovery"] {
        let c = get(op);
        for pos in 1..198 {
            h.case(
                &mut rows,
                &format!("{op}-action-byte-{pos}"),
                c,
                false,
                true,
                |_, ix, _| ix.data[pos] ^= 1,
            );
        }
    }
    for op in [
        "rotate",
        "beginRecovery",
        "rotateRecovery",
        "cancelRecovery",
    ] {
        let c = get(op);
        let key_action = c["kind"] != "cancelRecovery";
        for pos in [198, 199, 238, 400, 863] {
            h.case(
                &mut rows,
                &format!("{op}-signature-{pos}"),
                c,
                false,
                true,
                |_, ix, _| ix.data[pos] ^= 1,
            );
        }
        if key_action {
            for pos in [864, 865, 1000, 1760, 1761, 1762, 1801, 2200, 2426] {
                h.case(
                    &mut rows,
                    &format!("{op}-replacement-{pos}"),
                    c,
                    false,
                    true,
                    |_, ix, _| ix.data[pos] ^= 1,
                );
            }
        }
        for len in [0, 1, 197, 198, 863, 864, 1760, 1761, 2426] {
            if len < bytes(&c["instruction"]).len() {
                h.case(
                    &mut rows,
                    &format!("{op}-truncated-{len}"),
                    c,
                    false,
                    true,
                    |_, ix, _| ix.data.truncate(len),
                );
            }
        }
        h.case(
            &mut rows,
            &format!("{op}-trailing-byte"),
            c,
            false,
            true,
            |_, ix, _| ix.data.push(0),
        );
        h.case(
            &mut rows,
            &format!("{op}-stale-scratch-verdict"),
            c,
            false,
            false,
            |vm, ix, _| {
                edit(vm, h.scratch, |a| {
                    a.data.fill(0);
                    a.data[0] = 1;
                });
                ix.data[198] ^= 1;
            },
        );
    }
    for op in [
        "rotate",
        "beginRecovery",
        "rotateRecovery",
        "cancelRecovery",
        "completeRecovery",
    ] {
        let c = get(op);
        for pos in [0, 8, 40, 72, 104] {
            if op == "completeRecovery" && pos == 8 {
                continue;
            }
            h.case(
                &mut rows,
                &format!("{op}-state-identity-{pos}"),
                c,
                false,
                true,
                |vm, _, _| edit(vm, h.vault, |a| a.data[pos] ^= 1),
            );
        }
        for len in [0, 125, 2824, 2826] {
            h.case(
                &mut rows,
                &format!("{op}-state-length-{len}"),
                c,
                false,
                true,
                |vm, _, _| edit(vm, h.vault, |a| a.data.resize(len, 0)),
            );
        }
        h.case(
            &mut rows,
            &format!("{op}-wrong-owner"),
            c,
            false,
            true,
            |vm, _, _| edit(vm, h.vault, |a| a.owner = Pubkey::new_from_array([45; 32])),
        );
        h.case(
            &mut rows,
            &format!("{op}-readonly-vault"),
            c,
            false,
            true,
            |_, ix, _| ix.accounts[0].is_writable = false,
        );
        h.case(
            &mut rows,
            &format!("{op}-pending-byte"),
            c,
            false,
            true,
            |vm, _, _| edit(vm, h.vault, |a| a.data[1919] = 2),
        );
        for pos in [0, 1, 2] {
            h.case(
                &mut rows,
                &format!("{op}-missing-account-{pos}"),
                c,
                false,
                false,
                |_, ix, _| {
                    ix.accounts.remove(pos);
                },
            );
        }
        h.case(
            &mut rows,
            &format!("{op}-extra-account"),
            c,
            false,
            false,
            |_, ix, _| {
                ix.accounts
                    .push(AccountMeta::new_readonly(h.recipient, false))
            },
        );
        for (a, b) in [(0, 1), (0, 2), (1, 2)] {
            h.case(
                &mut rows,
                &format!("{op}-alias-{a}-{b}"),
                c,
                false,
                false,
                |_, ix, _| ix.accounts[b] = ix.accounts[a].clone(),
            );
        }
        h.case(
            &mut rows,
            &format!("{op}-scratch-owner"),
            c,
            false,
            false,
            |vm, _, _| {
                edit(vm, h.scratch, |a| {
                    a.owner = solana_system_interface::program::ID
                })
            },
        );
        for len in [0, 8703, 8705] {
            h.case(
                &mut rows,
                &format!("{op}-scratch-length-{len}"),
                c,
                false,
                false,
                |vm, _, _| edit(vm, h.scratch, |a| a.data.resize(len, 0)),
            );
        }
        h.case(
            &mut rows,
            &format!("{op}-readonly-scratch"),
            c,
            false,
            false,
            |_, ix, _| ix.accounts[1].is_writable = false,
        );
        h.case(
            &mut rows,
            &format!("{op}-wrong-system"),
            c,
            false,
            false,
            |_, ix, _| ix.accounts[2] = AccountMeta::new_readonly(h.recipient, false),
        );
        // The runtime demotes builtin program accounts to readonly before the
        // adapter sees them. Check that normalized input preserves behavior.
        h.case(
            &mut rows,
            &format!("{op}-system-writable-demoted"),
            c,
            true,
            false,
            |_, ix, _| ix.accounts[2].is_writable = true,
        );
        let mut vm = h.at(c, true);
        let ix = h.ix(c, true);
        h.record(
            &mut rows,
            &format!("{op}-compute-exhaustion"),
            &mut vm,
            &[ix],
            c,
            true,
            false,
            1000,
        );
        // First instruction is valid. A failing second instruction must undo
        // all key/counter changes and public cryptographic scratch writes.
        for lean in [false, true] {
            let mut vm = h.at(c, lean);
            let ix = h.ix(c, lean);
            let mut fail = h.ix(c, lean);
            fail.data = vec![255];
            h.record(
                &mut rows,
                &format!("{op}-transaction-rollback"),
                &mut vm,
                &[ix, fail],
                c,
                lean,
                false,
                MAX_CU,
            );
        }
    }
    // Initialization is outside this binary's scope and fails without writes.
    let c = get("rotate");
    h.case(
        &mut rows,
        "initialization-unsupported",
        c,
        false,
        false,
        |_, ix, _| ix.data = bytes(&h.f["initialize"]),
    );

    let mut end_states = vec![];
    for lean in [false, true] {
        let mut vm = if lean { h.lean.clone() } else { h.rust.clone() };
        for c in h.f["sequence"].as_array().unwrap() {
            assert_eq!(
                vm.get_account(&h.vault).unwrap().data,
                bytes(&c["beforeState"])
            );
            clock(&mut vm, n(&c["slot"]));
            let ix = h.ix(c, lean);
            h.record(
                &mut rows,
                &format!("sequence-{}", c["id"].as_str().unwrap()),
                &mut vm,
                &[ix],
                c,
                lean,
                c["accepted"].as_bool().unwrap(),
                MAX_CU,
            );
            if c["accepted"] == true && c["kind"] != "completeRecovery" {
                let replay = h.ix(c, lean);
                h.record(
                    &mut rows,
                    &format!("replay-{}", c["id"].as_str().unwrap()),
                    &mut vm,
                    &[replay],
                    c,
                    lean,
                    false,
                    MAX_CU,
                );
            }
        }
        end_states.push((vm.get_account(&h.vault), vm.get_account(&h.recipient)));
    }
    assert_eq!(end_states[0], end_states[1]);
    let lean_rows: Vec<_> = rows
        .iter()
        .filter(|r| r["implementation"] == "Lean")
        .collect();
    let maximum = lean_rows
        .iter()
        .filter(|r| r["accepted"] == true)
        .map(|r| r["computeUnits"].as_u64().unwrap())
        .max()
        .unwrap();
    let record = json!({"schema":1,"status":"passed","cases":lean_rows.len(),"accepted":lean_rows.iter().filter(|r|r["accepted"]==true).count(),
        "rejected":lean_rows.iter().filter(|r|r["accepted"]==false).count(),"differentialCases":rows.iter().filter(|r|r["implementation"]=="Rust V1").count(),
        "sequenceSteps":h.f["sequence"].as_array().unwrap().len(),"signedBoundaryFixtures":cases.len(),
        "maximumAcceptedComputeUnits":maximum,"results":rows});
    fs::write(
        root().join(std::env::var("POSTBASIS_LIFECYCLE_RECORD").unwrap_or_else(|_|"public/evidence/lean-lifecycle.json".into())),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "Lifecycle: {} cases; maximum accepted {maximum} CU",
        record["cases"]
    );
}
