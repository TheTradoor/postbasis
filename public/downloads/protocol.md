# Vault protocol v0.1

The first implementation controls native SOL with one operator and one recovery key. It has no generic execute instruction. Deposits are ordinary transfers into the PDA. Withdrawals preserve the account's rent reserve.

## Compatibility

Postbasis v0.1.1 retains the v1 wire identifiers from the initial research build. The literal `AVENOR` domain, `AVENOR01` state marker, and `avenor` PDA prefix are compatibility constants, not current product names. Rebranding does not change signatures, PDA addresses, or the state layout.

## Cryptographic encoding

Use standard SHAKE256 Falcon-512. Public keys are 897 bytes with header `0x09`. Detached signatures use a fixed 666-byte buffer with compressed header `0x39` and zero padding. Noble `falcon512padded` 0.7.1 produces this representation; `solana-falcon512` 0.2.1 verifies it. The optional TurboSHAKE variant is not enabled. All integers below are unsigned, little-endian.

## Canonical action: 197 bytes

| Offset | Bytes | Field |
| --- | --- | --- |
| 0 | 8 | `AVENOR`, `0x00`, `0x01` |
| 8 | 32 | Cluster namespace |
| 40 | 32 | Program ID |
| 72 | 32 | Vault PDA |
| 104 | 4 | Configuration version |
| 108 | 8 | Execution nonce |
| 116 | 8 | Expiry slot |
| 124 | 1 | Operation |
| 125 | 32 | Recipient; zero for non-transfers |
| 157 | 8 | Lamports; zero for non-transfers |
| 165 | 32 | SHA-256 of replacement key; zero otherwise |

Operations: 1 withdraw, 2 rotate operator, 3 begin recovery, 4 cancel recovery, 5 rotate recovery key. Both signer and verifier use these exact bytes. The verification slot must be no greater than expiry, and expiry must be at most 150 slots ahead of the current slot.

A replacement key signs `0x50 || canonical_action` as a possession proof, independently of the authorizing signature. The new key must differ from both existing keys.

## Instruction data

- `0`: initialize, followed by cluster (32), salt (32), recovery delay (8), operator public key (897), recovery public key (897), expiry (8), operator signature (666), recovery signature (666). Total: 3,207 bytes.
- `1`: execute, followed by canonical action (197), authorization signature (666), and, for key operations, replacement public key (897) and possession signature (666). Total: 864 or 2,427 bytes.
- `2`: complete recovery, with no payload. Anyone may submit it after the stored deadline.

The initialization signatures cover `AVENOR || 0x00 || 0x00`, cluster, program, derived vault, creator, salt, delay, `SHA256(operator_key || recovery_key)`, and expiry, in that order. This 216-byte message binds both keys and the recovery policy.

Initialize accounts: writable signing payer, writable derived vault, System Program. Execute accounts: writable vault, then writable recipient for a withdrawal. Completion needs only the writable vault. Time and rent are read from runtime sysvars, not caller-supplied account data.

## State: 2,825 bytes

| Offset | Bytes | Field |
| --- | --- | --- |
| 0 | 8 | `AVENOR01` |
| 8 | 32 | Cluster namespace |
| 40 | 32 | Creator |
| 72 | 32 | Immutable initial configuration commitment |
| 104 | 1 | PDA bump |
| 105 | 4 | Configuration version |
| 109 | 8 | Execution nonce |
| 117 | 8 | Recovery delay in slots |
| 125 | 897 | Operator public key |
| 1022 | 897 | Recovery public key |
| 1919 | 1 | Pending recovery flag |
| 1920 | 8 | Recovery completion slot |
| 1928 | 897 | Nominated operator public key |

The immutable commitment is `SHA256(AVENOR || 0x00 || 0x02 || cluster || raw_salt || delay_u64_le || initial_operator || initial_recovery)`. PDA seeds are `[b"avenor", creator, commitment]`, with the canonical bump established at initialization. Substituting the initial keys, namespace, salt, or delay produces a different address. The stored commitment remains unchanged after key rotation, so the vault address is stable. State ownership, length, magic, bump derivation, and writability are checked on every operation.

## Reference-model differences

The JavaScript model represents available spending balance after rent and uses caller-provided simulation slots. It does not emulate account ownership, the loader, runtime rollback, fees, syscalls, or PDA allocation. Rust execution tests cover those runtime-specific paths separately. The web lab generates ephemeral synthetic identifiers; those identifiers are not deployed program addresses.

## Integration

`src/sdk.mjs` exports key generation, PDA derivation, canonical action encoding, initialization data, execution data, and completion data. It intentionally does not submit transactions or connect wallets. Construct a Solana V1 message using a compatible SDK, set explicit compute and loaded-account limits, serialize it, and check its full envelope size before submission. Legacy transactions cannot carry initialization or key rotation.

The first release does not register keys in Solana's planned native recovery-key program. Supporting that interface will require its final specification and separate integration tests.
