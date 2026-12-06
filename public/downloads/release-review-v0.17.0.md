# v0.17.0 internal release review

This release adds local VM differential mutation testing and updates the documentation. The browser signing code and deployed Lean and Rust binaries remain unchanged. Browser and public-devnet evidence from v0.16 is preserved byte-for-byte and identified as historical evidence.

The initialization campaign covers 128 descriptor/key mutations and four valid controls across both implementations. The lifecycle campaign repeats the existing 17-step signed sequence with four reproducible mutation interleavings, including rollback and consumed-approval replay checks. Reports bind the tested source, fixtures and binaries by SHA-256. See the differential fuzzing guide for reproduction and limits.

During implementation, the first build exposed a Rust documentation-comment incompatibility in the shared test inclusion. The harness was corrected without changing protocol code. The first execution also required generating the deterministic fixture files in this workspace; the supported runner now generates them explicitly. Both campaigns subsequently completed successfully. Neither harness failure is counted as a protocol defect.

Physical-device testing, independent review, persistent recovery monitoring and production upgrade governance remain outstanding. No mainnet readiness or exhaustive verification is claimed.

The clean source-archive rebuild initially ran report verification before restoring the bundled ELFs. The build now verifies and restores release artifacts before validating the campaign hashes. The same archive rebuild remains a release gate.
