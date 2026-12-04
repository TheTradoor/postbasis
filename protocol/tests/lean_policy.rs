//! Local runtime harness only. The executable policy and probe are written in Lean.
use litesvm::LiteSVM;
use serde_json::{json, Value};
use solana_account::Account;
use solana_address::Address;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;
use std::{fs, path::PathBuf};

const MAGIC: u64 = 0x314e41454c4250;

fn payload(case: &Value) -> Vec<u8> {
    std::iter::once(MAGIC)
        .chain(
            case["input"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap().parse::<u64>().unwrap()),
        )
        .flat_map(u64::to_le_bytes)
        .collect()
}

#[allow(clippy::too_many_arguments)]
fn run(
    svm: &mut LiteSVM,
    payer: &Keypair,
    program: Address,
    data: Vec<u8>,
    writable: bool,
    owner: Address,
    size: usize,
    count: usize,
) -> (litesvm::types::TransactionResult, Vec<u8>) {
    let output = Address::new_unique();
    let initial = vec![0xaa; size];
    svm.set_account(
        output,
        Account {
            lamports: 10_000_000,
            data: initial,
            owner,
            ..Default::default()
        },
    )
    .unwrap();
    let meta = if writable {
        AccountMeta::new(output, false)
    } else {
        AccountMeta::new_readonly(output, false)
    };
    let ix = Instruction {
        program_id: program,
        data,
        accounts: vec![meta; count],
    };
    let tx = Transaction::new(
        &[payer],
        Message::new(&[ix], Some(&payer.pubkey())),
        svm.latest_blockhash(),
    );
    let result = svm.send_transaction(tx);
    let account = svm.get_account(&output).unwrap();
    assert_eq!(account.lamports, 10_000_000, "probe changed lamports");
    assert_eq!(account.owner, owner, "probe changed ownership");
    (result, account.data)
}

#[test]
fn lean_policy_matches_native_and_reference_vectors() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf();
    let bytes = fs::read(root.join("public/downloads/postbasis_lean_probe.so")).unwrap();
    assert_eq!(&bytes[..4], b"\x7fELF");
    assert_eq!(
        u32::from_le_bytes(bytes[48..52].try_into().unwrap()),
        3,
        "expected sBPF v3"
    );
    let fixtures: Value =
        serde_json::from_slice(&fs::read(root.join("lean/fixtures/cases.json")).unwrap()).unwrap();
    let cases = fixtures["cases"].as_array().unwrap();
    let mut svm = LiteSVM::new();
    let payer = Keypair::new();
    let program = Address::new_unique();
    svm.add_program(program, &bytes).unwrap();
    svm.airdrop(&payer.pubkey(), 1_000_000_000).unwrap();
    let mut tests = Vec::new();
    for case in cases {
        let label = case["label"].as_str().unwrap();
        let (result, data) = run(
            &mut svm,
            &payer,
            program,
            payload(case),
            true,
            program,
            64,
            1,
        );
        let meta = result.unwrap_or_else(|e| panic!("{label}: {e:?}"));
        let actual: Vec<String> = data
            .chunks_exact(8)
            .map(|b| u64::from_le_bytes(b.try_into().unwrap()).to_string())
            .collect();
        let expected: Vec<&str> = case["expected"]
            .as_array()
            .unwrap()
            .iter()
            .map(|x| x.as_str().unwrap())
            .collect();
        assert_eq!(actual, expected, "{label}");
        tests.push(json!({ "name": label, "passed": true, "computeUnits": meta.compute_units_consumed, "output": actual }));
    }
    let base = payload(&cases[0]);
    let mut invalid: Vec<(&str, Vec<u8>, bool, Address, usize, usize)> = vec![
        (
            "truncated-input",
            base[..base.len() - 1].to_vec(),
            true,
            program,
            64,
            1,
        ),
        (
            "extra-input",
            [base.as_slice(), &[0]].concat(),
            true,
            program,
            64,
            1,
        ),
        (
            "wrong-magic",
            [vec![0; 8], base[8..].to_vec()].concat(),
            true,
            program,
            64,
            1,
        ),
        ("readonly-result", base.clone(), false, program, 64, 1),
        ("wrong-owner", base.clone(), true, Address::default(), 64, 1),
        ("short-result", base.clone(), true, program, 63, 1),
        ("long-result", base.clone(), true, program, 65, 1),
        ("no-accounts", base.clone(), true, program, 64, 0),
        ("extra-accounts", base.clone(), true, program, 64, 2),
    ];
    let names = [
        "domain",
        "signature",
        "fields",
        "key",
        "possession",
        "destination",
    ];
    for (i, name) in names.iter().enumerate() {
        let mut data = base.clone();
        data[104 + i * 8..112 + i * 8].copy_from_slice(&2u64.to_le_bytes());
        invalid.push((name, data, true, program, 64, 1));
    }
    for (name, data, writable, owner, size, count) in &invalid {
        let (result, after) = run(
            &mut svm,
            &payer,
            program,
            data.clone(),
            *writable,
            *owner,
            *size,
            *count,
        );
        let error = result.expect_err(name);
        assert_eq!(after, vec![0xaa; *size], "{name}: mutation after rejection");
        tests.push(json!({ "name": format!("adapter/{name}"), "passed": true,
            "computeUnits": error.meta.compute_units_consumed }));
    }
    let min = tests[..cases.len()]
        .iter()
        .map(|t| t["computeUnits"].as_u64().unwrap())
        .min()
        .unwrap();
    let max = tests[..cases.len()]
        .iter()
        .map(|t| t["computeUnits"].as_u64().unwrap())
        .max()
        .unwrap();
    let record = json!({ "schema": 1, "status": "passed", "runtime": "LiteSVM 0.18.2",
        "elfBytes": bytes.len(), "policyCases": cases.len(), "adapterChecks": invalid.len(),
        "passed": tests.len(), "computeUnits": { "min": min, "max": max },
        "scope": "Local diagnostic ELF only. Supplied verification facts and slot are test inputs. No Falcon verifier, vault access, transfer, devnet deployment or production authorization.",
        "tests": tests });
    fs::write(
        root.join("public/evidence/lean-svm.json"),
        serde_json::to_string_pretty(&record).unwrap() + "\n",
    )
    .unwrap();
    println!(
        "PASS {} Lean ELF checks; {} bytes; policy CU {min}..{max}",
        tests.len(),
        bytes.len()
    );
}
