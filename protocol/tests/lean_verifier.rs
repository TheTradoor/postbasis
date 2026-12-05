//! Local VM runner for the Lean diagnostic, never a vault adapter.
use litesvm::LiteSVM;
use serde_json::{json, Value};
use solana_account::Account;
use solana_address::Address;
use solana_compute_budget_interface::ComputeBudgetInstruction;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::{fs, path::PathBuf};

const SIZE: usize = 8704;
const MAX_CU: u32 = 1_400_000;

/// Measure existing diagnostic modes on the same public fixture. Each mode
/// includes its own adapter overhead; these numbers are not additive stages.
#[test]
fn profile_verifier_components() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let elf_path = std::env::var("POSTBASIS_PROFILE_ELF")
        .map(PathBuf::from)
        .unwrap_or_else(|_| root.join("public/downloads/postbasis_lean_verifier.so"));
    let elf = fs::read(&elf_path).unwrap();
    let corpus: Value =
        serde_json::from_slice(&fs::read(root.join("lean/fixtures/verifier/cases.json")).unwrap())
            .unwrap();
    let c = corpus["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == "valid-0-197")
        .unwrap();
    let fields: Vec<_> = c["line"].as_str().unwrap().split_whitespace().collect();
    assert_eq!(fields[0], "verify");
    let pk = hex::decode(fields[1]).unwrap();
    let sig = hex::decode(fields[2]).unwrap();
    let msg = hex::decode(fields[3]).unwrap();
    assert_eq!((pk.len(), sig.len(), msg.len()), (897, 666, 197));
    let mut svm = LiteSVM::new();
    let program = Address::new_unique();
    let payer = Keypair::new();
    svm.add_program(program, &elf).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let adapter = Adapter {
        size: SIZE,
        owner: program,
        writable: true,
        input_writable: false,
        count: 2,
        duplicate: false,
    };
    let mut measures = serde_json::Map::new();
    let mut measure = |name: &str, mode, input: &[u8], limit| {
        let (result, data) = run(
            &mut svm,
            &payer,
            program,
            input,
            instruction(mode, limit),
            &adapter,
        );
        let meta = result.unwrap_or_else(|e| panic!("profile {name}: {e:?}"));
        measures.insert(name.into(), json!({"computeUnits":meta.compute_units_consumed,"inputBytes":input.len(),"mode":mode}));
        data
    };
    let key_data = measure("publicKey", 3, &pk, 0);
    let sig_data = measure("signature", 4, &sig, 0);
    let poly = [&key_data[64..4160], &sig_data[4160..8256]].concat();
    measure("polynomialProduct", 1, &poly, 0);
    let hash_input = [&sig[1..41], msg.as_slice()].concat();
    measure("hashToPoint", 5, &hash_input, 4096);
    let full = [
        897u64.to_le_bytes().as_slice(),
        666u64.to_le_bytes().as_slice(),
        197u64.to_le_bytes().as_slice(),
        pk.as_slice(),
        sig.as_slice(),
        msg.as_slice(),
    ]
    .concat();
    let data = measure("fullVerification", 0, &full, 4096);
    assert_eq!(word(&data, 0), 1);
    let record = json!({"schema":1,"runtime":"LiteSVM 0.18.2","fixture":"valid-0-197",
        "elfBytes":elf.len(),"measurements":measures,
        "scope":"Separate diagnostic instructions on one public fixture, each including adapter overhead. Components are not additive and exclude vault policy and account operations."});
    let output = std::env::var("POSTBASIS_PROFILE_OUTPUT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| root.join("public/evidence/lean-buffer-profile.json"));
    fs::write(
        output,
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!("PROFILE: {}", record["measurements"]);
}

#[test]
fn measure_two_verifications_in_one_transaction() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let elf = fs::read(root.join("public/downloads/postbasis_lean_verifier.so")).unwrap();
    let corpus: Value =
        serde_json::from_slice(&fs::read(root.join("lean/fixtures/buffer/cases.json")).unwrap())
            .unwrap();
    let fixture_case = corpus["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == "valid-0-197")
        .unwrap();
    let input = hex::decode(fixture_case["input"].as_str().unwrap()).unwrap();
    let program = Address::new_unique();
    let output = Address::new_unique();
    let fixture = Address::new_unique();
    let payer = Keypair::new();
    let mut svm = LiteSVM::new();
    svm.add_program(program, &elf).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    svm.set_account(
        output,
        Account {
            lamports: 100_000_000,
            data: vec![0xaa; SIZE],
            owner: program,
            ..Default::default()
        },
    )
    .unwrap();
    svm.set_account(
        fixture,
        Account {
            lamports: 100_000_000,
            data: input.clone(),
            owner: Address::new_unique(),
            ..Default::default()
        },
    )
    .unwrap();
    let ix = Instruction {
        program_id: program,
        data: instruction(0, 4096),
        accounts: vec![
            AccountMeta::new(output, false),
            AccountMeta::new_readonly(fixture, false),
        ],
    };
    let tx = Transaction::new(
        &[&payer],
        Message::new(
            &[
                ComputeBudgetInstruction::set_compute_unit_limit(MAX_CU),
                ix.clone(),
                ix,
            ],
            Some(&payer.pubkey()),
        ),
        svm.latest_blockhash(),
    );
    let (fits, cu, logs) = match svm.send_transaction(tx) {
        Ok(meta) => {
            assert_eq!(word(&svm.get_account(&output).unwrap().data, 0), 1);
            (true, meta.compute_units_consumed, meta.logs)
        }
        Err(e) => {
            assert!(
                e.meta.logs.iter().any(|l| l.contains("exceeded CUs meter")),
                "unexpected composition failure: {e:?}"
            );
            assert_eq!(
                svm.get_account(&output).unwrap().data,
                vec![0xaa; SIZE],
                "transaction did not roll back"
            );
            (false, e.meta.compute_units_consumed, e.meta.logs)
        }
    };
    assert_eq!(svm.get_account(&fixture).unwrap().data, input);
    assert_eq!(svm.get_account(&output).unwrap().lamports, 100_000_000);
    let record = json!({"schema":1,"runtime":"LiteSVM 0.18.2","messageBytes":197,
        "verificationInstructions":2,"fitsTransactionBudget":fits,"computeUnitLimit":MAX_CU,"computeUnits":cu,
        "fixture":"valid-0-197","logs":logs,
        "scope":"Two repeated valid diagnostic verifications in one transaction. No vault policy, key rotation, possession binding or transfer. This measures composition cost, not correctness of a custody adapter."});
    fs::write(
        root.join("public/evidence/lean-buffer-pair.json"),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!("COMPOSITION: two 197-byte verifications fit={fits}; {cu}/{MAX_CU} CU");
}

#[test]
fn verify_fixture_pairs_with_compute_headroom() {
    const PAIR_CEILING: u64 = 1_200_000;
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let elf = fs::read(root.join("public/downloads/postbasis_lean_verifier.so")).unwrap();
    let corpus: Value =
        serde_json::from_slice(&fs::read(root.join("lean/fixtures/buffer/cases.json")).unwrap())
            .unwrap();
    let cases: Vec<_> = corpus["cases"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["accepted"] == true && c["id"].as_str().unwrap().ends_with("-197"))
        .collect();
    assert_eq!(cases.len(), 8);
    let program = Address::new_unique();
    let payer = Keypair::new();
    let mut svm = LiteSVM::new();
    svm.add_program(program, &elf).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let mut results = Vec::new();
    let mut pairs: Vec<(&Value, &Value, &str)> = Vec::new();
    for first in &cases {
        for second in &cases {
            pairs.push((first, second, "matrix"));
        }
    }
    let flow_pairs = corpus["flowPairs"].as_array().unwrap();
    assert_eq!(flow_pairs.len(), 4);
    for pair in flow_pairs {
        let all = corpus["cases"].as_array().unwrap();
        let first = all.iter().find(|c| c["id"] == pair["first"]).unwrap();
        let second = all.iter().find(|c| c["id"] == pair["second"]).unwrap();
        pairs.push((first, second, pair["name"].as_str().unwrap()));
    }
    for (first, second, family) in pairs {
        let mut outputs = Vec::new();
        let mut fixtures = Vec::new();
        let mut message_bytes = Vec::new();
        let mut instructions = vec![ComputeBudgetInstruction::set_compute_unit_limit(MAX_CU)];
        for c in [first, second] {
            let output = Address::new_unique();
            let fixture = Address::new_unique();
            let bytes = hex::decode(c["input"].as_str().unwrap()).unwrap();
            message_bytes.push(word(&bytes, 16));
            let owner = Address::new_unique();
            svm.set_account(
                output,
                Account {
                    lamports: 100_000_000,
                    data: vec![0xaa; SIZE],
                    owner: program,
                    ..Default::default()
                },
            )
            .unwrap();
            svm.set_account(
                fixture,
                Account {
                    lamports: 100_000_000,
                    data: bytes.clone(),
                    owner,
                    ..Default::default()
                },
            )
            .unwrap();
            instructions.push(Instruction {
                program_id: program,
                data: instruction(0, 4096),
                accounts: vec![
                    AccountMeta::new(output, false),
                    AccountMeta::new_readonly(fixture, false),
                ],
            });
            outputs.push((output, c["norm"].as_str().unwrap().parse::<u64>().unwrap()));
            fixtures.push((fixture, owner, bytes));
        }
        let tx = Transaction::new(
            &[&payer],
            Message::new(&instructions, Some(&payer.pubkey())),
            svm.latest_blockhash(),
        );
        let meta = svm
            .send_transaction(tx)
            .unwrap_or_else(|e| panic!("pair {} / {}: {e:?}", first["id"], second["id"]));
        assert!(
            meta.compute_units_consumed <= PAIR_CEILING,
            "pair exceeds the reserved compute budget"
        );
        for (address, norm) in outputs {
            let account = svm.get_account(&address).unwrap();
            assert_eq!(word(&account.data, 0), 1);
            assert_eq!(word(&account.data, 8), norm);
            assert_eq!(account.owner, program);
            assert_eq!(account.lamports, 100_000_000);
        }
        for (address, owner, bytes) in fixtures {
            let account = svm.get_account(&address).unwrap();
            assert_eq!(account.data, bytes);
            assert_eq!(account.owner, owner);
            assert_eq!(account.lamports, 100_000_000);
        }
        results.push(json!({"family":family,"first":first["id"],"second":second["id"],"messageBytes":message_bytes,"computeUnits":meta.compute_units_consumed,"passed":true}));
    }
    let max = results
        .iter()
        .map(|r| r["computeUnits"].as_u64().unwrap())
        .max()
        .unwrap();
    let min = results
        .iter()
        .map(|r| r["computeUnits"].as_u64().unwrap())
        .min()
        .unwrap();
    let record = json!({"schema":1,"status":"passed","runtime":"LiteSVM 0.18.2",
        "pairs":results.len(),"matrixPairs":64,"matrixDistinctKeyPairs":56,"protocolMessagePairs":4,"computeUnitLimit":MAX_CU,"regressionCeiling":PAIR_CEILING,
        "computeUnits":{"min":min,"max":max},"minimumHeadroom":MAX_CU as u64-max,"results":results,
        "scope":"64 ordered pairs of public 197-byte-message fixtures and four pairs extracted from existing SDK initialization, rotation and recovery fixtures (197/198/216-byte messages). Separate results and fixtures; both verdicts and norms checked. Public message bytes are supplied by the caller. No runtime authority binding, vault policy, custody adapter, transfer or worst-case compute proof."});
    fs::write(
        root.join("public/evidence/lean-buffer-composition.json"),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "PAIR GATE: 68 pairs; maximum {max} CU; {} CU remaining",
        MAX_CU as u64 - max
    );
}

struct Adapter {
    size: usize,
    owner: Address,
    writable: bool,
    input_writable: bool,
    count: usize,
    duplicate: bool,
}

#[allow(clippy::too_many_arguments)]
fn run(
    svm: &mut LiteSVM,
    payer: &Keypair,
    program: Address,
    input: &[u8],
    instruction: Vec<u8>,
    adapter: &Adapter,
) -> (litesvm::types::TransactionResult, Vec<u8>) {
    let output = Address::new_unique();
    let fixture = Address::new_unique();
    let fixture_owner = Address::new_unique();
    svm.set_account(
        output,
        Account {
            lamports: 100_000_000,
            data: vec![0xaa; adapter.size],
            owner: adapter.owner,
            ..Default::default()
        },
    )
    .unwrap();
    svm.set_account(
        fixture,
        Account {
            lamports: 100_000_000,
            data: input.to_vec(),
            owner: fixture_owner,
            ..Default::default()
        },
    )
    .unwrap();
    let mut accounts = vec![
        AccountMeta {
            pubkey: output,
            is_signer: false,
            is_writable: adapter.writable,
        },
        AccountMeta {
            pubkey: if adapter.duplicate { output } else { fixture },
            is_signer: false,
            is_writable: adapter.input_writable,
        },
    ];
    accounts.resize(adapter.count, AccountMeta::new_readonly(fixture, false));
    let ix = Instruction {
        program_id: program,
        data: instruction,
        accounts,
    };
    let tx = Transaction::new(
        &[payer],
        Message::new(
            &[ComputeBudgetInstruction::set_compute_unit_limit(MAX_CU), ix],
            Some(&payer.pubkey()),
        ),
        svm.latest_blockhash(),
    );
    let result = svm.send_transaction(tx);
    let after = svm.get_account(&output).unwrap();
    assert_eq!(after.lamports, 100_000_000);
    assert_eq!(after.owner, adapter.owner);
    let after_input = svm.get_account(&fixture).unwrap();
    assert_eq!(after_input.data, input, "fixture data changed");
    assert_eq!(after_input.lamports, 100_000_000);
    assert_eq!(after_input.owner, fixture_owner);
    (result, after.data)
}

fn instruction(mode: u64, limit: u64) -> Vec<u8> {
    [mode.to_le_bytes(), limit.to_le_bytes()].concat()
}
fn word(data: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(data[off..off + 8].try_into().unwrap())
}

#[test]
fn lean_falcon_sbf_matches_reference() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let elf = fs::read(root.join("public/downloads/postbasis_lean_verifier.so")).unwrap();
    assert_eq!(&elf[..4], b"\x7fELF");
    assert_eq!(u32::from_le_bytes(elf[48..52].try_into().unwrap()), 3);
    let fixtures: Value =
        serde_json::from_slice(&fs::read(root.join("lean/fixtures/buffer/cases.json")).unwrap())
            .unwrap();
    let cases = fixtures["cases"].as_array().unwrap();
    let mut svm = LiteSVM::new();
    let program = Address::new_unique();
    let payer = Keypair::new();
    svm.add_program(program, &elf).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let good = || Adapter {
        size: SIZE,
        owner: program,
        writable: true,
        input_writable: false,
        count: 2,
        duplicate: false,
    };
    let mut results = Vec::new();
    for c in cases {
        let name = c["id"].as_str().unwrap();
        let mode = c["mode"].as_u64().unwrap();
        let input = hex::decode(c["input"].as_str().unwrap()).unwrap();
        let (result, data) = run(
            &mut svm,
            &payer,
            program,
            &input,
            instruction(mode, c["limit"].as_u64().unwrap()),
            &good(),
        );
        let cu = if let Some(code) = c["error"].as_u64() {
            let e = result.expect_err(name);
            let actual = format!("{:?}", e.err);
            if code < (1u64 << 32) {
                assert!(
                    actual.contains(&format!("Custom({code})")),
                    "{name}: {actual}"
                );
            } else {
                assert!(
                    actual.contains("InvalidInstructionData"),
                    "{name}: {actual}"
                );
            }
            assert_eq!(
                data,
                vec![0xaa; SIZE],
                "{name}: error did not roll back writes"
            );
            e.meta.compute_units_consumed
        } else {
            let meta = result.unwrap_or_else(|e| panic!("{name}: {e:?}"));
            if let Some(output) = c["output"].as_str() {
                let expected = hex::decode(output).unwrap();
                let off = if mode == 1 || mode == 4 { 4160 } else { 64 };
                assert_eq!(
                    &data[off..off + expected.len()],
                    &expected,
                    "{name}: output"
                );
            }
            if let Some(norm) = c["norm"].as_str() {
                assert_eq!(word(&data, 8), norm.parse::<u64>().unwrap(), "{name}: norm");
            }
            if let Some(accepted) = c["accepted"].as_bool() {
                assert_eq!(word(&data, 0), u64::from(accepted), "{name}: verdict");
            }
            meta.compute_units_consumed
        };
        results.push(json!({"id": name, "kind": c["kind"], "passed": true,
            "computeUnits": cu, "accepted": c["accepted"], "error": c["error"]}));
        if results.len() % 500 == 0 {
            println!("Checked {} fixture cases", results.len());
        }
    }
    let base = cases.iter().find(|c| c["accepted"] == true).unwrap();
    let input = hex::decode(base["input"].as_str().unwrap()).unwrap();
    let mut invalid = Vec::new();
    let mut a = good();
    a.size -= 1;
    invalid.push(("short-result", a, instruction(0, 4096), input.clone()));
    let mut a = good();
    a.size += 1;
    invalid.push(("long-result", a, instruction(0, 4096), input.clone()));
    let mut a = good();
    a.writable = false;
    invalid.push(("readonly-result", a, instruction(0, 4096), input.clone()));
    let mut a = good();
    a.input_writable = true;
    invalid.push(("writable-fixture", a, instruction(0, 4096), input.clone()));
    let mut a = good();
    a.owner = Address::new_unique();
    invalid.push(("wrong-owner", a, instruction(0, 4096), input.clone()));
    let mut a = good();
    a.duplicate = true;
    invalid.push(("aliased-accounts", a, instruction(0, 4096), input.clone()));
    for count in [0, 1, 3] {
        let mut a = good();
        a.count = count;
        invalid.push(("account-count", a, instruction(0, 4096), input.clone()));
    }
    for data in [
        vec![],
        vec![0; 15],
        vec![0; 17],
        instruction(6, 0),
        instruction(0, 4097),
        instruction(0, u64::MAX),
    ] {
        invalid.push(("instruction-envelope", good(), data, input.clone()));
    }
    for data in [
        vec![],
        input[..23].to_vec(),
        input[..input.len() - 1].to_vec(),
        [input.clone(), vec![0]].concat(),
        [u64::MAX.to_le_bytes().to_vec(), input[8..].to_vec()].concat(),
    ] {
        invalid.push(("fixture-envelope", good(), instruction(0, 4096), data));
    }
    for (i, (name, adapter, ix, data)) in invalid.iter().enumerate() {
        let (result, after) = run(&mut svm, &payer, program, data, ix.clone(), adapter);
        let e = result.expect_err(name);
        assert_eq!(after, vec![0xaa; adapter.size], "{name}: mutation");
        results.push(
            json!({"id":format!("adapter/{name}-{i}"),"kind":"adapter","passed":true,
            "computeUnits":e.meta.compute_units_consumed}),
        );
    }
    let mut groups = serde_json::Map::new();
    for kind in [
        "verify", "poly", "shake", "pk", "sig", "point", "adapter", "limits",
    ] {
        let group: Vec<_> = results.iter().filter(|r| r["kind"] == kind).collect();
        let cu: Vec<_> = group
            .iter()
            .map(|r| r["computeUnits"].as_u64().unwrap())
            .collect();
        groups.insert(
            kind.into(),
            json!({"count":cu.len(),"min":cu.iter().min(),"max":cu.iter().max()}),
        );
    }
    let record = json!({"schema":1,"status":"passed","runtime":"LiteSVM 0.18.2",
        "elfBytes":elf.len(),"scratchBytes":SIZE,"computeUnitLimit":MAX_CU,
        "passed":results.len(),"groups":groups,
        "scope":"Local diagnostic with caller-supplied public fixtures. No vault authorization, custody integration, network deployment, cryptographic proof or independent audit.","results":results});
    fs::write(
        root.join("public/evidence/lean-buffer.json"),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "PASS {} checks; {} bytes; groups {}",
        results.len(),
        elf.len(),
        record["groups"]
    );
}
