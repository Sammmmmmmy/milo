# Hidden acceptance / regression suite

These specs are **platform-owned acceptance tests**. They are intentionally
kept outside generated projects (`app/`):

- Builder/QA agents do not see them in the workspace or prompts, so generated
  code cannot overfit to them;
- they are **not hidden from the user, reviewer or evaluator** — they live in
  the repository/CI and are part of the product's acceptance contract;
- they complement (not replace) the visible QA tests in `app/tests/` and
  `app/tests/e2e/`: visible tests are auditable in the project; hidden specs
  provide an independent oracle and replay evaluator-reported regressions.

## Contents

- `todo-crud.json` — real-browser + real-API/DB flow: add → reload → toggle →
  delete → assert zero rows; run against a published todo fixture.
- 2048 fixed-board direction, persistence (single row / rapid writes / refresh),
  unit-test and smoke gates are implemented in the platform (`src/lib/`) and are
  not copied into generated projects; replay real-browser regression for 2048
  with `MILO_2048_PROJECT_ID=<id> pnpm test:e2e`.
- QA-authored scenarios in `app/tests/e2e/qa-*.json` use the same DSL and can
  be replayed with `MILO_QA_SPECS=<file> pnpm test:qa-hidden` when exported from
  a project.

## Run

```bash
# hidden todo flow against a published todo fixture (local or deployed)
MILO_BASE_URL=http://localhost:3000 MILO_E2E_PROJECT_ID=<todoProjectId> pnpm test:qa-hidden

# replay a QA-authored scenario file
MILO_BASE_URL=http://localhost:3000 MILO_E2E_PROJECT_ID=<id> \
  MILO_QA_SPECS=/path/to/qa-title.json pnpm test:qa-hidden

# 2048 real-browser regression (rapid input, reload, single row)
MILO_2048_PROJECT_ID=<id> pnpm test:e2e
```

Hidden specs require deterministic fixtures (clean data / known UI labels).
When adding an evaluator-reported bug, add/refresh a spec here or a platform
gate, then run it in CI and before publishing the acceptance fixtures.
