# ZFace

**Your face. Your key.** A local biometric access layer for a Zcash wallet dashboard.

Built as a proof of concept for the Zcash Build Weekend — Identity, Access & Communication track.

[Download source ZIP](https://github.com/RaimDar/ZFace/archive/refs/heads/main.zip) · [Русская документация](README.ru.md) · [Security model](SECURITY.md) · [Changelog](CHANGELOG.md)

## Demo

The recorded walkthrough will be linked here after publication. For a live demonstration, follow the [demo script](docs/DEMO_SCRIPT.md) and [Testnet setup](docs/TESTNET.md).

## The idea

A single stolen credential should not be enough to open a private financial dashboard. ZFace requires both a personal .key file and a locally verified face before opening its interface. A fresh verification is required to authorize preparation or signing of a Testnet payment.

ZFace does not replace a Zcash wallet. Zillions Keychain manages wallet keys and signs transactions in its own approval window.

## What works in v0.6.2

| Capability | Scope |
| --- | --- |
| Language | English (default) and Russian, switch instantly; preference persists on this browser |
| Enrollment and login | One local owner; possession of a random credential plus face matching and a head-turn challenge |
| Zillions Keychain integration | Explicit connection and local account binding; Mainnet and Testnet bindings are separate |
| Read-only balance and history | Experimental Mainnet scan of supported shielded pools and one transparent address; consent required |
| Receive | Locally generated address QR or ZIP-321 payment request, independently decoded before display |
| Real Testnet payment | Transparent inputs and outputs only; fresh biometric and key check, Zillions signing, separate broadcast confirmation |
| Transaction tracking | Check a Testnet TXID for its reported block, confirmations, mempool/fork/not-found status; optional encrypted local snapshots |
| Session protection | Automatic lock, access log, no background balance or transaction queries without consent |

**Validation milestone:** the developer's local Windows integration test of v0.5.1 received an acceptance response from a real Testnet node. Acceptance is not block confirmation. This release adds status lookup; a live end-to-end confirmation check is still to be performed on that PC.

No Mainnet spending, shielded spending, zero-knowledge proof of identity, or hardware-backed biometric verification is implemented.

## Architecture

```mermaid
flowchart LR
  A[Browser: camera + .key] -->|Loopback| B[FastAPI authentication]
  B --> C[(Local SQLite)]
  B -->|Authorized session| D[ZFace dashboard]
  D <-->|Explicit approval| E[Zillions Keychain]
  D -->|Consent: read-only| F[Mainnet data services]
  D -->|Plan + signed transaction| G[Local validation]
  G -->|Testnet only, TLS| H[Zcash Foundation lightwalletd]
  D -->|Consent: TXID lookup| H
```

- Face detection and embeddings: OpenCV YuNet and SFace. Camera frames are processed on the same computer; raw photos are not intentionally stored.
- The possession credential contains randomness, not a deterministic key derived from a face. The server saves a digest of the credential and a Fernet-encrypted face template. The local encryption key is stored alongside the database.
- Authentication and payment authorization are enforced by the backend; a one-time challenge checks several poses, with time and attempt limits.
- The web server listens only on 127.0.0.1:8000. A cookie-backed session expires after 5 idle minutes or 10 total minutes.
- Testnet transactions are planned using the pinned official Zillions zcore WASM and independently checked against the authorized transparent payment before broadcast.
- Blockchain reads are not offline: explicitly approved queries go to external services. See [SECURITY.md](SECURITY.md).

## Quick start

**Windows x64, Python 3.12 or 3.11, a webcam and a Chromium browser.**

1. [Download the source ZIP](https://github.com/RaimDar/ZFace/archive/refs/heads/main.zip) and extract it, or clone this repository. Install Python from [python.org](https://www.python.org/downloads/).
2. Run `start_windows.bat`. It creates the virtual environment, installs dependencies and downloads two hash-verified ONNX models.
3. Open [http://127.0.0.1:8000](http://127.0.0.1:8000) in the browser; grant camera access.
4. Register your own face, download the .key file, sign out, and log in with your key plus the requested head turns. Keep the key private. English is the default; choose RU or EN in the header at any time. Only this language preference is stored in browser local storage. Native file dialogs and the Zillions extension use their own language.

Manual setup (macOS/Linux; Python 3.11/3.12):

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python setup_models.py
.venv/bin/python app.py
```

Windows manual setup: use `py -3.12 -m venv .venv` and `.venv\Scripts\python.exe` in place of the virtual-environment Python above.

**Upgrading from v0.5.1, v0.6 or v0.6.1:** stop ZFace; copy the new source files over the old project. Keep data/, models/, .venv/, static/zcore/ and your private key file. Start again, then hard-refresh the page. The existing enrollment is preserved.

### Connect a wallet

Install Zillions Keychain 0.19.0 in the same browser. Log into ZFace, click **Connect Zillions**, approve the local origin inside the extension, then explicitly bind the selected account. If you switch accounts or lock the extension, the panel hides the previous account's information. Mainnet is read-only in ZFace.

### Try a real Testnet transaction

Use a separate Chromium profile and a **separate, disposable Testnet wallet**. Never import a real wallet seed or replace your Mainnet extension. Obtain confirmed transparent tZEC. ZFace scans the displayed external address and internal change indices 0–9 of the connected Testnet account; confirmed change from a previous transparent payment can be reused. Other external addresses, internal indices beyond 9, unconfirmed outputs and shielded funds are not supported. The test coins have no monetary value.

1. Run start_windows.bat once, stop the server, and run setup_testnet.bat to install the hash-verified official planner. Restart ZFace.
2. Load a separate Testnet build of Zillions Keychain 0.19.0 with its offscreen signing page present; see [Testnet setup notes](docs/TESTNET.md). A prebuilt extension is not included in this repository.
3. In ZFace, connect and bind the Testnet account. Open the payment section and select the real tZEC sending mode. Enter a different valid transparent Testnet recipient and a test amount. Consent to the address lookup (the Testnet node can correlate addresses and IP), then review the available UTXO balance, recipient, fee and change. If a previous broadcast was uncertain, check its TXID before preparing another payment.
4. Re-enter your .key, complete the face challenge and approve signing **inside Zillions**. This does not yet broadcast.
5. Confirm the separate **Broadcast to Testnet** action. Copy the TXID from the response. Do not send again merely because an RPC response is uncertain.
6. Open **Transaction status · Testnet**. Paste your TXID (filled automatically after an attempted broadcast), consent to the lookup, and click **Check confirmations**. Optionally save the result locally. A new lookup is needed for updated confirmations.

The tracker reports a snapshot from one Testnet service, not independent chain verification. Not-found is distinct from a network error and does not prove that a transaction was never sent.

## Tests

With the Python dependencies and models installed:

```sh
python -m unittest discover -s tests -v
node --test tests/*.cjs
```

Node.js is needed only for the JavaScript tests. To enable the three real-WASM offline tests, install the planner with `python setup_zcore.py`, then set ZFACE_ZCORE_TEST_DIR to the **absolute path** of static/zcore before running the Node command. The fixtures are synthetic and do not broadcast transactions.

For v0.6.2: **33 Python tests and 28 JavaScript tests passed**, including three official WASM tests. The new tests use fictional outpoints and synthetic seed material to sign/prove internal-only and mixed external/internal transactions offline, check address metadata, reject unavailable inputs, and verify fresh change selection. The existing auth, session, binding, balance/history, QR, expiry, tracking and localization tests also pass. A live repeat payment with the new scan is not yet verified; the previous v0.5.1 live acceptance does not prove confirmation or that the missing UTXOs are actually on change addresses.

## Security and next steps

This is a hackathon MVP, not an audited security product. Biometric matching and pose checks can be spoofed; a compromised local machine can bypass the entire access layer. Zillions can still be opened independently. External data services can correlate requests with an IP address. A lost ZFace file has no automatic recovery mechanism. Do not use this prototype to protect real funds.

Future development: stronger presentation-attack detection; measured biometric error rates; hardware-backed local secrets and recovery; independent security review; shielded transaction support; improved confirmation verification.

## External projects

- [Zillions Keychain 0.19.0](https://github.com/anoma/zillions/releases/tag/zillions-keychain-v0.19.0)
- [OpenCV Zoo](https://github.com/opencv/opencv_zoo)
- [Zcash lightwallet protocol](https://github.com/zcash/lightwallet-protocol)
- [ZIP-321 payment requests](https://zips.z.cash/zip-0321)
- [Zcash Foundation](https://zfnd.org/)

The extension, model weights and planner are separate upstream components; they are not bundled here. Their licenses apply independently. The ZFace author's own project license has not yet been selected.
