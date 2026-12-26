# PetInOS — Open-core Community Edition

Local-first pet-trade operating system: trade graph, quotes, orders, documents,
compliance ledger, GEO visibility, support tickets, role/tenant isolation, and an
agent with human approval gates.

> Community edition is Apache-2.0 licensed and runs fully offline with synthetic
> seed data. It does not connect to any third-party company directory, external
> identity provider, or hosted service. Commercial modules, hosted cloud, and
> industry data feeds are described in [`COMMERCIAL.md`](COMMERCIAL.md).

## Quick start

```bash
cp .env.example .env
node app/migrate.mjs
node app/server.mjs
```

Open `http://127.0.0.1:7081`. Default local admin is created by the migration.

## Tests

```bash
node --check app/server.mjs
node --check app/public/app.js
node app/tests/geo-visibility.mjs
node app/tests/auth-register-e2e.mjs
```

## Documentation

- [`docs/PRODUCT-SPEC.md`](docs/PRODUCT-SPEC.md) — product design
- [`docs/TECH-HANDOFF.md`](docs/TECH-HANDOFF.md) — architecture
- [`docs/GEO-DISCOVERY.md`](docs/GEO-DISCOVERY.md) — GEO visibility engine
- [`docs/ELECTRON-DESKTOP.md`](docs/ELECTRON-DESKTOP.md) — desktop shell
- [`CONTRIBUTING.md`](CONTRIBUTING.md) · [`SECURITY.md`](SECURITY.md) · [`CHANGELOG.md`](CHANGELOG.md)

## License

Apache License 2.0. See [`LICENSE`](LICENSE).
