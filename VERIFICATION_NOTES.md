Livermore Step 10.10.1 — Automation Engine Audit & Hardening

Baseline inspected: Livermore(20261210-190312).zip

Changes in this increment:
- Validate automation rules when they enter the rule book and before processing restored rule books.
- Reject malformed rule fields, invalid status values and inconsistent trigger metadata.
- Validate trailing-stop high-water and stop-price invariants.
- Reject duplicate rule IDs in restored automation books.
- Validate OCO group shape, stock/quantity consistency and allowed lifecycle states.
- Validate market snapshot prices/ticks and reject duplicate snapshots for the same stock instead of silently selecting the last quote.
- Add focused tests for malformed restored rules, duplicate IDs, duplicate/invalid snapshots and orphan OCO groups.
- Update README to mark Step 10.9 complete and document the full Step 10.10 breakdown.

Verification performed in the available Linux environment:
- `tsc -p tsconfig.app.json --noEmit` using the environment's TypeScript 5.8.3: PASSED.
- Standalone runtime smoke checks for OCO triggering, malformed rule rejection, duplicate rule rejection, duplicate snapshot rejection and orphan OCO rejection: PASSED.
- Focused Vitest test could not start because the uploaded node_modules contains Windows-only Rolldown native dependencies and lacks a Linux binding. This is an environment/dependency issue; it is not a test assertion failure.

Required local verification on the Windows development machine:
- `npm test -- tests/automation.test.ts`
- `npm test -- tests/automation-execution.test.ts tests/automation-oco-execution.test.ts`
- `npm test`
- `npm run lint`
- `npm run build`

Do not mark all of Step 10.10 complete yet. This package completes the first implementation increment only.
