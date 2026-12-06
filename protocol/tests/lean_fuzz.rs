//! Reproducible mutation campaigns against the distributed Lean and Rust ELFs.
//! Setup mirrors the initialization suite; the historical corpus remains unchanged.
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
fn clock(vm: &mut LiteSVM, slot: u64) {
    let mut c = vm.get_sysvar::<Clock>();
    c.slot = slot;
    vm.set_sysvar(&c);
}
fn payer() -> Keypair {
    Keypair::new_from_array([8; 32])
}
fn scratch() -> Pubkey {
    Pubkey::new_from_array([23; 32])
}
fn send(
    vm: &mut LiteSVM,
    ix: &[Instruction],
    lean: bool,
    limit: u32,
) -> (TransactionResult, usize) {
    let cfg = v1::TransactionConfig::empty()
        .with_compute_unit_limit(limit)
        .with_loaded_accounts_data_size_limit(64 * 1024 * 1024)
        .with_heap_size(if lean { 32768 } else { 262144 });
    let msg =
        v1::Message::try_compile_with_config(&payer().pubkey(), ix, vm.latest_blockhash(), cfg)
            .unwrap();
    let tx = VersionedTransaction::try_new(VersionedMessage::V1(msg), &[&payer()]).unwrap();
    let size = wincode::serialize(&tx).unwrap().len();
    assert!(size <= 4096, "V1 size {size}");
    (vm.send_transaction(tx), size)
}
fn account(lamports: u64, data: Vec<u8>, owner: Pubkey) -> Account {
    Account {
        lamports,
        data,
        owner,
        executable: false,
        rent_epoch: u64::MAX,
    }
}
fn vm(program: Pubkey, lean: bool) -> LiteSVM {
    let mut vm = LiteSVM::new().with_transaction_history(0);
    vm.airdrop(&payer().pubkey(), 100_000_000_000).unwrap();
    clock(&mut vm, 1000);
    vm.add_program_from_file(
        program,
        root().join(if lean {
            "public/downloads/postbasis_lean_vault.so"
        } else {
            "public/downloads/postbasis_vault.so"
        }),
    )
    .unwrap();
    vm.set_account(
        scratch(),
        account(
            vm.minimum_balance_for_rent_exemption(8704),
            vec![0xa5; 8704],
            program,
        ),
    )
    .unwrap();
    vm
}
fn init(program: Pubkey, c: &Value, lean: bool) -> Instruction {
    let mut accounts = vec![
        AccountMeta::new(payer().pubkey(), true),
        AccountMeta::new(key(&c["vault"]), false),
    ];
    if lean {
        accounts.push(AccountMeta::new(scratch(), false));
    }
    accounts.push(AccountMeta::new_readonly(
        solana_system_interface::program::ID,
        false,
    ));
    Instruction {
        program_id: program,
        accounts,
        data: bytes(&c["instruction"]),
    }
}
fn run_case(
    rows: &mut Vec<Value>,
    program: Pubkey,
    c: &Value,
    id: &str,
    prefund: u64,
    accepted: bool,
    compare: bool,
    change: impl Fn(&mut LiteSVM, &mut Vec<Instruction>, bool),
) {
    let vault = key(&c["vault"]);
    let mut ends = vec![];
    for lean in if compare {
        vec![false, true]
    } else {
        vec![true]
    } {
        let mut vm = vm(program, lean);
        clock(&mut vm, n(&c["slot"]));
        if prefund > 0 {
            vm.set_account(
                vault,
                account(prefund, vec![], solana_system_interface::program::ID),
            )
            .unwrap();
        }
        let mut ix = vec![init(program, c, lean)];
        change(&mut vm, &mut ix, lean);
        let mut watched = vec![vault, scratch()];
        watched.extend(ix.iter().flat_map(|i| i.accounts.iter().map(|m| m.pubkey)));
        watched.sort();
        watched.dedup();
        watched.retain(|k| *k != payer().pubkey());
        let before: Vec<_> = watched.iter().map(|k| (*k, vm.get_account(k))).collect();
        let payer_before = vm.get_balance(&payer().pubkey()).unwrap();
        let (result, size) = send(&mut vm, &ix, lean, 1_400_000);
        assert_eq!(result.is_ok(), accepted, "{id} lean={lean}: {result:?}");
        if accepted {
            let state = vm.get_account(&vault).unwrap();
            assert_eq!(state.data, bytes(&c["expectedState"]), "{id}");
            assert_eq!(state.owner, program);
            assert!(!state.executable);
            assert_eq!(
                state.lamports,
                prefund.max(vm.minimum_balance_for_rent_exemption(2825))
            );
            assert_eq!(
                payer_before - vm.get_balance(&payer().pubkey()).unwrap(),
                5000 + state.lamports - prefund
            );
            ends.push(state);
        } else {
            for (k, a) in before {
                assert_eq!(vm.get_account(&k), a, "{id} rollback {k}");
            }
            assert_eq!(
                payer_before - vm.get_balance(&payer().pubkey()).unwrap(),
                5000,
                "{id} payer rollback except fee"
            );
        }
        let (cu, error) = match result {
            Ok(m) => (m.compute_units_consumed, None),
            Err(e) => (e.meta.compute_units_consumed, Some(format!("{:?}", e.err))),
        };
        if lean && accepted {
            assert!(cu <= 1_200_000, "{id} compute regression {cu}");
        }
        rows.push(json!({"id":id,"implementation":if lean{"Lean"}else{"Rust V1"},"accepted":accepted,"computeUnits":cu,"transactionBytes":size,"error":error}));
    }
    if ends.len() == 2 {
        assert_eq!(ends[0], ends[1], "{id} complete account differential");
    }
}

fn next(state: &mut u64) -> u64 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    *state
}

#[test]
fn seeded_initialization_mutations() {
    let fixtures: Value = serde_json::from_slice(
        &fs::read(root().join("lean/fixtures/initialize/cases.json")).unwrap(),
    )
    .unwrap();
    let program = key(&fixtures["program"]);
    let base = &fixtures["cases"][0];
    let mut rows = vec![];
    let seeds = [0x170001_u64, 0x170002, 0x170003, 0x170004];
    for seed in seeds {
        let mut rng = seed;
        for iteration in 0..32 {
            // Initialization's descriptor and public keys precede the signatures.
            // Mutating these bytes must never reuse the original possession proofs.
            let offset = (next(&mut rng) % 1875) as usize;
            let mask = 1u8 << (next(&mut rng) % 8);
            let prefund = next(&mut rng) % 20_000_000;
            let id = format!("seed-{seed:x}-case-{iteration}-offset-{offset}-mask-{mask}");
            run_case(
                &mut rows,
                program,
                base,
                &id,
                prefund,
                false,
                true,
                |_, instructions, _| instructions[0].data[offset] ^= mask,
            );
        }
        // Valid controls prevent a blanket rejecting implementation from passing.
        run_case(
            &mut rows,
            program,
            base,
            &format!("seed-{seed:x}-valid"),
            next(&mut rng) % 20_000_000,
            true,
            true,
            |_, _, _| {},
        );
    }
    let record = json!({"schema":1,"status":"passed","seeds":seeds,
        "mutationCases":128,"validControls":4,"implementations":["Lean","Rust V1"],
        "scope":"Seeded initialization descriptor/public-key bit mutations and prefunding variation. Both compiled ELFs execute in LiteSVM. Rejections preserve watched accounts, including scratch, and charge only the transaction fee. Valid controls compare full resulting accounts. This bounded campaign is not coverage-guided fuzzing or an exhaustive proof.",
        "results":rows});
    fs::write(
        root().join("public/evidence/initialization-fuzz.json"),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
}

#[test]
fn seeded_lifecycle_interleavings() {
    let init_f: Value = serde_json::from_slice(
        &fs::read(root().join("lean/fixtures/initialize/cases.json")).unwrap(),
    )
    .unwrap();
    let life: Value = serde_json::from_slice(
        &fs::read(root().join("lean/fixtures/lifecycle/cases.json")).unwrap(),
    )
    .unwrap();
    let program = key(&init_f["program"]);
    let base = &init_f["cases"][0];
    let vault = key(&base["vault"]);
    let recipient = key(&life["recipient"]);
    let mut rows = vec![];
    for seed in [0x170011_u64, 0x170012, 0x170013, 0x170014] {
        let mut machines = [vm(program, false), vm(program, true)];
        for (index, machine) in machines.iter_mut().enumerate() {
            send(
                machine,
                &[init(program, base, index == 1)],
                index == 1,
                1_400_000,
            )
            .0
            .unwrap();
            send(
                machine,
                &[
                    solana_system_interface::instruction::transfer(
                        &payer().pubkey(),
                        &vault,
                        1_000_000_000,
                    ),
                    solana_system_interface::instruction::transfer(
                        &payer().pubkey(),
                        &recipient,
                        10_000_000,
                    ),
                ],
                index == 1,
                1_400_000,
            )
            .0
            .unwrap();
        }
        let mut rng = seed;
        for c in life["sequence"].as_array().unwrap() {
            let original = bytes(&c["instruction"]);
            let mut corrupted = original.clone();
            // The signed action is 197 bytes; completion has no signed envelope.
            let offset = if original.len() > 197 {
                1 + (next(&mut rng) % 197) as usize
            } else {
                0
            };
            corrupted[offset] ^= 1u8 << (next(&mut rng) % 8);
            if original.len() == 1 {
                corrupted = vec![255];
            }
            let repeats = 1 + next(&mut rng) % 3;
            for index in 0..2 {
                let lean = index == 1;
                let machine = &mut machines[index];
                clock(machine, n(&c["slot"]));
                assert_eq!(
                    machine.get_account(&vault).unwrap().data,
                    bytes(&c["beforeState"])
                );
                let mut accounts = vec![AccountMeta::new(vault, false)];
                if c["kind"] == "transfer" {
                    accounts.push(AccountMeta::new(recipient, false));
                }
                if lean {
                    accounts.extend([
                        AccountMeta::new(scratch(), false),
                        AccountMeta::new_readonly(solana_system_interface::program::ID, false),
                    ]);
                }
                for attempt in 0..repeats {
                    let watched = [vault, recipient, scratch()];
                    let before: Vec<_> = watched.iter().map(|k| machine.get_account(k)).collect();
                    let result = send(
                        machine,
                        &[Instruction {
                            program_id: program,
                            accounts: accounts.clone(),
                            data: corrupted.clone(),
                        }],
                        lean,
                        1_400_000,
                    )
                    .0;
                    assert!(
                        result.is_err(),
                        "seed={seed:x} case={} mutation={offset} attempt={attempt} lean={lean}",
                        c["id"]
                    );
                    for (key, expected) in watched.iter().zip(before) {
                        assert_eq!(
                            machine.get_account(key),
                            expected,
                            "rejected mutation changed account"
                        );
                    }
                }
                let result = send(
                    machine,
                    &[Instruction {
                        program_id: program,
                        accounts: accounts.clone(),
                        data: original.clone(),
                    }],
                    lean,
                    1_400_000,
                )
                .0;
                assert_eq!(
                    result.is_ok(),
                    c["accepted"].as_bool().unwrap(),
                    "seed={seed:x} {} lean={lean}",
                    c["id"]
                );
                assert_eq!(
                    machine.get_account(&vault).unwrap().data,
                    bytes(&c["expectedState"])
                );
                assert_eq!(
                    machine.get_account(&vault).unwrap().lamports,
                    machine.minimum_balance_for_rent_exemption(2825) + n(&c["expectedBalance"])
                );
                let cu = match &result {
                    Ok(m) => m.compute_units_consumed,
                    Err(e) => e.meta.compute_units_consumed,
                };
                if lean && result.is_ok() {
                    assert!(cu <= 1_200_000);
                }
                if result.is_ok() && original.len() > 1 {
                    let before = machine.get_account(&vault);
                    let recipient_before = machine.get_account(&recipient);
                    let scratch_before = machine.get_account(&scratch());
                    assert!(
                        send(
                            machine,
                            &[Instruction {
                                program_id: program,
                                accounts,
                                data: original.clone()
                            }],
                            lean,
                            1_400_000
                        )
                        .0
                        .is_err(),
                        "consumed approval replayed"
                    );
                    assert_eq!(machine.get_account(&vault), before);
                    assert_eq!(machine.get_account(&recipient), recipient_before);
                    assert_eq!(machine.get_account(&scratch()), scratch_before);
                }
                rows.push(json!({"seed":seed,"case":c["id"],"lean":lean,"mutations":repeats,"offset":offset,"accepted":result.is_ok(),"computeUnits":cu}));
            }
            for address in [vault, recipient, payer().pubkey()] {
                assert_eq!(
                    machines[0].get_account(&address),
                    machines[1].get_account(&address),
                    "seed={seed:x} {} full-account mismatch {address}",
                    c["id"]
                );
            }
        }
    }
    fs::write(root().join("public/evidence/lifecycle-fuzz.json"), serde_json::to_string_pretty(&json!({
        "schema":1,"status":"passed","seeds":[0x170011,0x170012,0x170013,0x170014],
        "scope":"Four reproducible mutation interleavings around a signed lifecycle corpus. Real initialization and funding, repeated malformed requests, consumed-approval replay, full vault/recipient/payer comparison after each step. Scratch is implementation-specific and checked for rollback separately. Sequential duplicate submissions model nonce contention, not simultaneous validator execution.","results":rows
    })).unwrap()+"\n").unwrap();
}
