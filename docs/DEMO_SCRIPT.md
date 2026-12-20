# ZFace — 2–3 minute demo video

Record at 1080p in a separate Testnet browser profile. Use your own face, a disposable test wallet, and no real funds. Select EN in the ZFace header before recording. Use English narration or subtitles. The separate Zillions extension retains its own language. Do not expose the .key contents, seeds, private keys, personal Mainnet addresses, browser notifications or config files.

| Time | Screen action | English narration |
| --- | --- | --- |
| 0:00–0:15 | Show ZFace login screen and title | “I'm presenting ZFace, a local biometric access layer for Zcash. The idea is simple: your face, your key. Both are required to unlock the dashboard.” |
| 0:15–0:45 | Show existing registration or enroll a fresh profile; log out and log in with the .key and head-turn challenge | “A personal file acts as the possession credential. OpenCV verifies a face locally using a pose challenge. Photos are not intentionally stored, and the biometric template is encrypted on the device.” |
| 0:45–1:05 | Connect the separate Testnet Keychain, approve and bind the account; optionally briefly show a prepared QR | “ZFace connects to Zillions Keychain without asking for its seed or spending keys. The wallet remains responsible for its own keys and signatures. QR payment requests are generated locally.” |
| 1:05–1:35 | Select real tZEC payment, enter a different Testnet transparent address, inspect amount and fee, repeat key-and-face verification | “To authorize a test payment, I must verify both factors again. I can review the recipient, amount, fee and change before anything is signed.” |
| 1:35–2:00 | Approve the signature inside the extension and separately broadcast; display accepted TXID | “Zillions signs the transaction inside the extension. ZFace checks it against the approved transparent payment and sends it only to Testnet after a separate confirmation.” |
| 2:00–2:20 | Show TXID tracker; consent, check, optionally save status | “I can look up the transaction's status and block confirmations. Results can be stored locally as encrypted snapshots. Node acceptance and block confirmation are different states.” |
| 2:20–2:40 | Show README or final title | “ZFace is a working prototype, not an audited wallet. Mainnet is read-only, and real sending is limited to transparent Testnet transactions. My next steps are stronger liveness detection, hardware-backed secrets and shielded payments.” |

If the network is slow, demonstrate the previously accepted Testnet TXID using the tracker. Do not replace the result with a fake status. Clearly label the status returned by the node; if it is pending, say it is pending. Show a confirmed result only if the lookup succeeds. If the connection fails, show the actual failure and use a previously recorded genuine accepted-broadcast clip.

Suggested video title: **ZFace — Local Biometric Access for Zcash | Demo**

Suggested repository description: **A local Zcash dashboard protected by face verification and a personal key file, with Zillions Keychain integration and transparent Testnet payments.**
