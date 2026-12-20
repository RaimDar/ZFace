# Final submission checklist

## 1. Freeze and verify the MVP
- [ ] Back up the user's existing private ZFace files away from the source archive.
- [ ] Install v0.6.2 over the existing code without replacing runtime data or the tested extension.
- [ ] Log in with the existing .key and face; log out and check that sensitive UI is hidden.
- [ ] Check the previously accepted Testnet TXID. Record the result, including whether it is still pending, not found, or confirmed. A network error is not proof of a failed broadcast.
- [ ] Opt into local status history, restart, log in, and verify the saved snapshot. Clear it if desired.
- [ ] If demonstrating a fresh payment, use only a funded disposable Testnet wallet and an alternative Testnet recipient. Confirm it in the Zillions window and broadcast separately; avoid retrying uncertain payments.
- [ ] Keep the already working Testnet extension separate from Mainnet.

## 2. Publish the GitHub repository
- [ ] Create a new empty repository named ZFace. Use the project source from the clean release ZIP, not the populated working folder.
- [ ] Review README.md, README.ru.md, SECURITY.md, docs/, test fixtures and source.
- [ ] Decide on a license for the original ZFace code, and review the licenses of all upstream dependencies before distribution. This source package does not select a license for you or include upstream extension binaries, model weights or WASM.
- [ ] Inspect the staged files (git status and git diff --cached --name-only). Make sure data/, .venv/, static/zcore/, wallet/browser folders, .key files, local RPC credentials, .onnx files, logs and earlier ZIP archives are absent.
- [ ] Commit, push, and test setup from a clean clone or downloaded ZIP.
- [ ] Add a demo link and sanitized screenshots after recording. Include an actual Testnet TXID only if you intend to publish that test address/activity relationship; never publish Mainnet wallet data.

## 3. Record and submit
- [ ] Select EN using the language switch, then record the English demo using DEMO_SCRIPT.md; show only genuine statuses.
- [ ] Capture the working UI and optional test report. Blur non-demo wallet details and personal information.
- [ ] In the event submission form, provide the GitHub repository, video link and concise description as requested by the actual rules.
- [ ] Verify both links open in a logged-out/incognito window before submission.
- [ ] Describe the prototype accurately: it is an access layer around the ZFace interface, not a new wallet, ZK identity proof or audited biometric lock for Zillions.

## Suggested short submission description

ZFace is a local-first Zcash access dashboard that combines a personal .key file with on-device face verification. It integrates Zillions Keychain for account connection and signing while keeping biometric processing local. The MVP includes read-only Mainnet information, QR payment requests, real transparent Testnet payments with fresh authorization, and transaction status tracking. The prototype aims to make wallet-adjacent access more convenient without asking users to surrender their wallet spending keys.
