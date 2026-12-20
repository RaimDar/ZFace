# Changelog

## v0.6.2 — Reuse transparent Testnet change

- Scan the current external address and first ten internal change addresses of the connected Testnet account with explicit consent.
- Retain and verify derivation scope/index for each UTXO; select fresh change, show available confirmed balance and recheck the actual spent sources before broadcast.
- Mainnet remains read-only; the separate key/face, Keychain signing and broadcast approvals are unchanged.
- Validation: 33 Python and 28 JavaScript tests passed, including official WASM internal-only and mixed-input offline signing/proving. Live repeat-payment verification remains outstanding.

## v0.6.1 — English / Russian interface

- Add an EN/RU language selector on every screen, with English as the default and a saved browser-local preference.
- Translate ZFace interface text, application messages and confirmation prompts without changing wallet or authentication logic.
- Switch without reloading, new network requests or modifying wallet data. Native file dialogs and external extension UI retain their own language.
- Validation: 28 Python and 25 JavaScript tests passed, including both official WASM tests; an additional simulated-server DOM smoke test passed.

## v0.6 — MVP

- Add explicit Testnet TXID lookup with block height, confirmation count and pending, fork or not-found states.
- Allow optional encrypted local status history. Refresh snapshots manually or clear saved entries.
- Prefill the tracker after an attempted Testnet broadcast without making an automatic lookup.
- Preserve the previously tested transparent Testnet payment flow, local enrollment and separate Mainnet/Testnet account bindings.
- Provide English and Russian documentation, security limitations and a demo script.

**Validation:** 28 Python tests and 21 JavaScript tests passed in development, including two offline tests using the verified official WASM planner. A prior local v0.5.1 test received a Testnet node acceptance response; block confirmation is a distinct check.

**Scope:** transparent Testnet payments only, read-only Mainnet information. This is not an audited wallet or a zero-knowledge identity system.

## Earlier MVP milestones

- v0.5.1: correct transparent NU8 transaction expiry validation.
- v0.5: transparent Testnet planning, fresh key-and-face authorization, Zillions signature approval and separate broadcast.
- v0.4 / v0.4.1: shielded balance history, local receive QR and payment-request drafts, session auto-lock and access log; QR decoding verification.
- v0.3: experimental read-only Mainnet balance.
- v0.1–v0.2: local biometric enrollment, credential file and Zillions account connection.
