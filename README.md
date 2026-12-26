# PetInOS — Open-core Community Edition

Local-first pet-trade operating system: trade graph, quotes, orders, documents,
compliance ledger, GEO visibility, support tickets, role/tenant isolation, and an
agent with human approval gates.

> Community edition is Apache-2.0 licensed and runs fully offline with synthetic
> seed data. It does not connect to any third-party company directory, external
> identity provider, or hosted service. Commercial modules, hosted cloud, and
> industry data feeds are described in [`COMMERCIAL.md`](COMMERCIAL.md).

## Quick start (source)

Requires Node.js >= 22 and PostgreSQL >= 14.

```bash
# 1. Create the database once (use your local PostgreSQL superuser)
createdb -h 127.0.0.1 -p 55432 petinos

# 2. Configure and start
cp .env.example .env
npm install && npm run migrate && npm start
```

Open `http://127.0.0.1:7081`. Migrations create the demo tenant and local admin.

## Prebuilt desktop app

Download the signed macOS arm64 `.dmg` from the
[GitHub Releases](https://github.com/GlobalPetIndex/petinos/releases) page (or
[petin.ai/download](https://petin.ai/download)). The desktop bundle ships its
own embedded PostgreSQL and sidecar — no Node.js or PostgreSQL install needed.
macOS arm64 only; first launch of the unsigned/notarization-pending build may
require right-click → Open.

## Tests

```bash
npm test
```

## Documentation

- [`docs/PRODUCT-SPEC.md`](docs/PRODUCT-SPEC.md) — product design
- [`docs/TECH-HANDOFF.md`](docs/TECH-HANDOFF.md) — architecture
- [`docs/GEO-DISCOVERY.md`](docs/GEO-DISCOVERY.md) — GEO visibility engine
- [`docs/ELECTRON-DESKTOP.md`](docs/ELECTRON-DESKTOP.md) — desktop shell
- [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CHANGELOG.md`](CHANGELOG.md)

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
