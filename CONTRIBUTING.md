# Contributing to PetInOS

PetInOS is an independent, local-first open-source workbench for small pet
trade businesses. Contributions must keep the core usable without private
customer data, external identity dependencies or hidden network calls.

Before opening a pull request:

1. Run `bash app/tests/open-source-release.sh`.
2. Run the smallest relevant acceptance suite, then `bash app/tests/run-all.sh` when the database is available.
3. Do not add real customer, supplier, contact, product, quote or document data.
4. Do not add credentials, private URLs, external SSO, or commercial connector code.
5. Add or update a regression test for a repaired workflow.

Product rules: deterministic business rules calculate money, margin, quantities
and status transitions; AI assists with drafts and explanations; write actions
must be reviewable; imports are previewed before commit; tenant isolation is
tested for every tenant-owned record.
