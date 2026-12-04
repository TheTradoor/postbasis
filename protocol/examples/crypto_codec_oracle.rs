//! Test-only adapter for the exact codec source already locked by Cargo.
//! check-lean-crypto.mjs resolves and hashes that source before compilation.
use std::{env, fs};

const N: usize = 512;
const Q: u32 = 12289;

#[allow(dead_code)]
mod codec {
    include!(env!("POSTBASIS_FALCON_CODEC"));
}

fn main() {
    let input = fs::read_to_string(env::args().nth(1).expect("fixture file")).unwrap();
    for line in input.lines() {
        let mut parts = line.split(' ');
        let kind = parts.next().unwrap();
        if kind == "shake" {
            continue;
        }
        let encoded = parts.next().unwrap();
        let bytes = if encoded == "-" {
            vec![]
        } else {
            hex::decode(encoded).unwrap()
        };
        match kind {
            "pk" => {
                let mut coefficients = [0u32; N];
                if bytes.len() != 897
                    || bytes[0] != 0x09
                    || !codec::decode_pubkey_u32(&bytes[1..], &mut coefficients)
                {
                    println!("err");
                } else {
                    println!("ok {}", coefficients.map(|n| n.to_string()).join(","));
                }
            }
            "sig" => {
                let mut coefficients = [0i16; N];
                if bytes.len() != 666
                    || bytes[0] != 0x39
                    || !codec::decompress_signature(&bytes[41..], &mut coefficients)
                {
                    println!("err");
                } else {
                    println!(
                        "ok {} {}",
                        hex::encode(&bytes[1..41]),
                        coefficients.map(|n| n.to_string()).join(",")
                    );
                }
            }
            _ => panic!("unknown fixture kind"),
        }
    }
}
