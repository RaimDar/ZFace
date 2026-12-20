# Zillions Testnet extension setup

This is a separate upstream wallet component. ZFace does not distribute or require modification of the installed Mainnet extension. These notes describe the release configuration used in the previous successful Windows Testnet test. A fresh extension rebuild was not performed as part of v0.6.

## For an existing v0.5.1 installation

Keep the working Testnet extension exactly as installed, including its offscreen signing fix. Do not replace it or move its unpacked directory, because browser extension identity and local wallet storage may depend on that directory. Start the updated ZFace server and use the same dedicated Chrome Testnet profile.

## For a new installation

1. Create a separate Chrome profile. Do not copy the Mainnet vault, browser data or seed.
2. Obtain the source archive from the [official Zillions Keychain 0.19.0 release](https://github.com/anoma/zillions/releases/tag/zillions-keychain-v0.19.0), commit b1d5b5efe95d985740ae8e0696330966aaa5fbe3. Inspect and verify the release assets. Follow upstream licensing requirements (the extension declares GPL-3.0-or-later).
3. In the extracted workspace, verify the upstream zcore package and Sapling parameters are present at the locations specified by its WXT build configuration. Use upstream build instructions if an asset is missing; do not use unverified binaries.
4. Check that apps/keychain/entrypoints/offscreen/index.html exists. If it is missing from the release source archive, restore that exact file from the [same upstream commit](https://github.com/anoma/zillions/blob/b1d5b5efe95d985740ae8e0696330966aaa5fbe3/apps/keychain/entrypoints/offscreen/index.html), which loads its existing main.ts module. Do not patch the wallet's signing authorization or disable security checks.
5. With Node.js 24 and pnpm 10.34.9 installed, run the workspace commands (PowerShell):

```powershell
$env:ZCASH_NETWORK = "test"
pnpm install --frozen-lockfile
pnpm --filter zillions-keychain chrome:build
```

On Bash, use export ZCASH_NETWORK=test instead of the first line. The network is a build-time setting, not an in-wallet toggle. If the build fails, use the upstream documentation rather than switching to Mainnet.

6. Inspect the built Chromium extension (usually apps/keychain/.output/chrome-mv3). Confirm offscreen.html, manifest.json, WASM and required assets are present. Load this unpacked folder via chrome://extensions in the dedicated Testnet profile.
7. Create a new disposable Testnet wallet. Verify that its account shows Testnet prefixes such as utest1 and tm. If prefixes do not match, stop. Use only confirmed tZEC from a trusted Testnet source. Never purchase test coins or send real ZEC to a test address.

The extension handles all wallet keys and the signature approval. ZFace's own setup_testnet.bat installs a distinct, hash-verified copy of the zcore planning module for the dashboard; it does not install or modify the extension.

## Troubleshooting

- **Page failed to load** during signature approval: check that offscreen.html exists and was built with its correct script/assets. Keep the known working build if available.
- **No confirmed transparent UTXO:** v0.6.2 scans the displayed source and internal change indices 0–9 of the selected Testnet account. A different recipient will not fund the source. Check the previous TXID and that the original paying account has confirmed transparent funds. Other external addresses, more distant internal indices, shielded balances and unconfirmed change are outside this MVP. If all ten change indices have been used, a new account or future extended scan is required.
- **Expired or uncertain transaction:** do not automatically retry. Check the TXID with ZFace's tracker; a fresh plan may be needed after verifying the previous transaction's state.
- **Node accepted:** the broadcast was acknowledged; block inclusion requires a status check.

For the event submission, the simplest reliable live demonstration is using the already verified separate test extension on the developer's PC. A public release of an independently built extension should include the corresponding upstream source, licenses, exact build configuration and any changes as required by its license.
