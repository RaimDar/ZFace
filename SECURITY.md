# Security and privacy

ZFace is an experimental access layer for its own locally running interface, not a security boundary around the entire wallet or operating system.

## Design and threat model

- A successful login requires both a credential and a sufficiently matching face, checked by the Python backend. The key contains random entropy; it is not a face hash or a Zcash private key.
- A pose challenge checks a randomized sequence of head turns. It is an experimental heuristic, not presentation-attack detection certified against photos, prerecorded video, deepfakes or injected camera frames. No measured FAR/FRR or population-scale evaluation is available.
- Face vectors are encrypted at rest using Fernet. SQLite also contains credential digests, account fingerprints and fixed-name audit events. The master encryption key lives in the same local data directory. Encryption does not protect against an attacker with access to the complete machine, local process or master key.
- Wallet seeds and spending keys are not requested by ZFace. Zillions signs Testnet transactions in its own interface. A local account fingerprint is a consistency check, not cryptographic proof of ownership.
- The app serves only loopback, with Host/Origin checks and short-lived sessions. There is no deployment configuration for safely serving over the public internet. Do not expose the server to the LAN or internet.
- Only Testnet transparent payments may be broadcast by the application. Mainnet and shielded spending are deliberately disabled. Do not use real funds for testing.
- Losing the credential prevents normal login; there is no automatic recovery or rotation. A reset creates a separate local enrollment and does not recover anything in Zillions.

## Information flows

| Data | Destination / persistence |
| --- | --- |
| Camera frames | Local browser → loopback backend; not intentionally persisted as photos |
| Face vector | Encrypted local SQLite record |
| Language preference | Browser local storage contains only the EN/RU setting |
| Credential | Owner's downloaded .key file; digest in local SQLite |
| Account details | Browser and extension; local binding stores a fingerprint |
| Balance/history reads | With consent: Mainnet ChainSafe lightwalletd sees the queried transparent address, Heliax sees scan requests and found-note nullifiers; both can see IP and timing. Balance/history results are not written to disk by ZFace |
| Testnet planning and broadcast | With consent: fixed Testnet lightwalletd sees the current external address, up to ten internal change addresses, signed transaction and IP; the node may correlate these addresses |
| TXID lookup | With consent: same Testnet service sees TXID, IP, timing. Response is one node's snapshot, not locally verified consensus |
| Saved status snapshots | Explicit opt-in only; up to 50 deduplicated encrypted results in local SQLite, with a digest of TXID and last-check time stored separately |
| Access log | Up to 200 fixed event names and UTC timestamps; no credentials, frames, amounts or addresses |

Deleting saved snapshots logically removes entries from SQLite; it is not a guarantee of secure erasure from filesystem or backups. Clipboard contents and exported QR files are under the user's control. Third-party extension behavior and third-party service retention are outside ZFace's control.

## Before sharing

Never publish a populated data directory, downloaded .key file, local RPC configuration, logs with personal details, wallet backup, browser profile or screenshots showing secrets. Use a fresh disposable Testnet wallet for judging. Do not disclose any seed, spending key or biometric template to report an issue.

ZFace has not undergone an independent security audit. Treat failures as prototype issues and use a separate test environment.
