# PetInOS Electron

## Two build paths — do not mix them up

| Script | Output | Signing | Use |
|---|---|---|---|
| `build-mac.sh` | ad-hoc bundle | ad-hoc (`-`) | local sidecar tests |
| `build-mac-release.sh` | **the artifact that ships** | Developer ID + hardened runtime + notarised + stapled | releases |

```bash
VERSION=0.4.0 RELEASE_NOTES=$'第一条\n第二条' bash build-mac-release.sh
VERSION=0.4.0 SKIP_NOTARY=1 bash build-mac-release.sh   # sign only, no notarisation wait
bash build-win.sh                                        # Windows x64 portable zip (still 0.2.0, unsigned)
bash build-all.sh
```

Output: `../dist-electron/` (dmg + `.sha256` + `updates/petinos-latest-mac-arm64.json`).

The release script is what produces the dmg users download, so it also writes the
update feed from the file it just notarised — bytes and sha256 cannot drift.

## What is inside the bundle

`Contents/Resources/` carries the whole local stack, not just a browser shell:

- `sidecar/` — `server.mjs` + `public/` + `lib/` + `docs/` + `suppliers/` + `sandbox/sql/` + `node_modules`
- `pg/` — thin embedded PostgreSQL (aarch64, ~103 MB, relocatable)
- `knowledge/` — playbook / skill knowledge base

The build aborts if any relative `import` inside `sidecar/` cannot be resolved.
That check exists because a missing module still signs and notarises fine and
only explodes on the customer's first launch (`ERR_MODULE_NOT_FOUND`).

## Runtime modes

- default: local-first mode with the bundled sidecar and embedded PostgreSQL
- `open PetInOS.app --args --local`: boots the bundled sidecar on
  `127.0.0.1:7081` and the embedded PostgreSQL (initdb on first run,
  scram auth, port discovered not hard-coded)
- data: `~/Library/Application Support/PetInOS` (override with `PETINOS_USER_DATA`)

Updates are disabled unless the release operator explicitly sets
`PETINOS_UPDATE_FEED`; when enabled they are only shown as a banner and never
installed silently. See
[`../docs/ELECTRON-DESKTOP.md`](../docs/ELECTRON-DESKTOP.md).
