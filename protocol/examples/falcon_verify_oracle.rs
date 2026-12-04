//! Differential oracle using unchanged, hash-pinned dependency sources.
use solana_falcon512::{Falcon512Pubkey, Falcon512Signature};
use std::{env, fs};
const N: usize = 512;
const Q: u32 = 12289;
#[allow(dead_code)]
mod codec {
    include!(env!("POSTBASIS_FALCON_CODEC"));
}
#[allow(dead_code)]
mod ntt {
    include!(env!("POSTBASIS_FALCON_NTT"));
    // Expose final coefficients through the same last-level butterfly kernel
    // used by the dependency's fused norm pass. No upstream source is changed.
    pub fn finish_inverse(r: &mut [u32; N]) {
        for j in 0..N / 2 {
            let (a, b) =
                gs_butterfly_lazy_step(r[j] as u64, r[j + N / 2] as u64, INV_ZETAS[1] as u64);
            r[j] = (a % Q as u64) as u32;
            r[j + N / 2] = (b % Q as u64) as u32;
        }
    }
}
fn decode(s: &str) -> Vec<u8> {
    if s == "-" {
        vec![]
    } else {
        hex::decode(s).unwrap()
    }
}
fn ints(s: &str) -> Vec<i64> {
    if s == "-" {
        vec![]
    } else {
        s.split(',').map(|x| x.parse().unwrap()).collect()
    }
}
fn product(mut h: [u32; N], s: [i16; N]) -> [u32; N] {
    ntt::ntt(&mut h);
    let prepared = h.map(|x| (u64::from(x) * u64::from(ntt::N_INV) % u64::from(Q)) as u16);
    let mut b = [0u32; N];
    ntt::ntt_main_levels_from_signed(&mut b, &s);
    ntt::fused_last_fwd_mul_first_inv(&mut b, &prepared);
    ntt::inv_ntt_main_levels(&mut b);
    ntt::finish_inverse(&mut b);
    b
}
fn csv<T: ToString>(a: &[T]) -> String {
    a.iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>()
        .join(",")
}
fn main() {
    for line in fs::read_to_string(env::args().nth(1).unwrap())
        .unwrap()
        .lines()
    {
        let p: Vec<_> = line.split(' ').collect();
        match p[0] {
            "point" => {
                let nonce = decode(p[1]);
                let message = decode(p[2]);
                if nonce.len() != 40 || p[3] != "4096" {
                    println!("skip");
                    continue;
                }
                let mut c = [0u16; N];
                codec::hash_to_point::<false>(&nonce, &message, &mut c);
                println!("ok {}", csv(&c.map(|x| u32::from(x) % Q)));
            }
            "poly" => {
                let h = ints(p[1]);
                let s = ints(p[2]);
                if h.len() != N
                    || s.len() != N
                    || h.iter().any(|x| *x < 0 || *x >= i64::from(Q))
                    || s.iter().any(|x| x.abs() > 2047)
                {
                    println!("err polynomial-input");
                    continue;
                }
                println!(
                    "ok {}",
                    csv(&product(
                        std::array::from_fn(|i| h[i] as u32),
                        std::array::from_fn(|i| s[i] as i16)
                    ))
                );
            }
            "verify" => {
                let pk = decode(p[1]);
                let sig = decode(p[2]);
                let message = decode(p[3]);
                if p[4] != "4096" {
                    println!("skip");
                    continue;
                }
                let accepted = match (
                    Falcon512Pubkey::<false>::try_from(pk.as_slice()),
                    Falcon512Signature::try_from(sig.as_slice()),
                ) {
                    (Ok(k), Ok(s)) => s.verify(&message, &k),
                    _ => false,
                };
                let mut h = [0u32; N];
                let mut s = [0i16; N];
                if pk.len() != 897
                    || sig.len() != 666
                    || pk[0] != 9
                    || sig[0] != 0x39
                    || !codec::decode_pubkey_u32(&pk[1..], &mut h)
                    || !codec::decompress_signature(&sig[41..], &mut s)
                {
                    assert!(!accepted);
                    println!("invalid");
                    continue;
                }
                let mut c = [0u16; N];
                codec::hash_to_point::<false>(&sig[1..41], &message, &mut c);
                let product = product(h, s);
                let mut norm = 0u64;
                for i in 0..N {
                    let r = (i64::from(c[i]) - i64::from(product[i])).rem_euclid(i64::from(Q));
                    let centered = if r > 6144 { r - i64::from(Q) } else { r };
                    norm += (centered * centered + i64::from(s[i]) * i64::from(s[i])) as u64;
                }
                assert_eq!(
                    accepted,
                    norm <= 34034726,
                    "public verifier and staged NTT disagree"
                );
                println!("ok {} {}", accepted, norm);
            }
            _ => println!("skip"),
        }
    }
}
