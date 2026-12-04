# Third-party notices

Postbasis's original code is licensed under Apache-2.0. Its dependencies retain their own licenses and are identified in package-lock.json and Cargo.lock.

- Noble post-quantum, curves, and hashes: Paul Miller and contributors, MIT. The npm packages include their license files.
- solana-falcon512: Blueshift contributors, MIT. The crate includes its license. The native cryptography test adapter includes the exact locked codec source at build time; it is not vendored or changed.
- solana-shake: Blueshift contributors, MIT. Existing transitive dependency, also used by the test-only codec adapter.
- LiteSVM: LiteSVM contributors, Apache-2.0.
- Solana / Agave SDK libraries: their respective contributors; see individual crate licenses.
- Solana Kit 8.0.0: Anza and contributors, MIT. See the package license.
- Lean 4: Lean FRO and contributors, Apache-2.0. Used for the abstract specification and executable policy; the toolchain is not bundled in the release.
- lean-svm: Anatoly Yakovenko and contributors, Apache-2.0. Pinned compiler dependency, not original Postbasis code. See lean/lake-manifest.json.
- esbuild: Evan Wallace and contributors, MIT.
- Inter: Rasmus Andersson and contributors, SIL Open Font License 1.1. See licenses/Inter-OFL.txt.
- Manrope: Mikhail Sharanda, Mirko Velimirovic and contributors, SIL Open Font License 1.1. See licenses/Manrope-OFL.txt.
- Space Grotesk: Florian Karsten and contributors, SIL Open Font License 1.1. See licenses/SpaceGrotesk-OFL.txt.

The logo, layout, and animated lattice are original project assets. No Behance artwork is included. Mentioning an upstream project is attribution, not a claim of affiliation or endorsement.
