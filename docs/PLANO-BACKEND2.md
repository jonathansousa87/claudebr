PLANO BACKEND CONSENSO — P0, B0 A B9

RULES
- P0 may commit existing frontend work without editing it; only B9 authors new `web/` changes. B0–B8 may change `src/`, backend tests, and contract docs.
- B9 authoring `web/` changes supersedes the two-implementer split of `docs/PLANO-CONSENSO.md`: `docs/PLANO-UI.md` concluded and was removed, so there is no interface implementer left to receive pendências. Contract change accepted by the product owner with this amendment (2026-08-26). B0–B8 still never touch `web/`.
- Preserve unrelated work; test first; one commit per task; run `npm run check`.
- P0 freezes the real inherited-failure allowlist — empty at baseline, because `npm run check` is green today; later commits add no failures outside it, which here means none at all.
- Never infer tool permission.
- Order: P0 → B0 → B1a → B1b → B2 → B3 → B4 → B5 → B6 → B7 → B8 → B9.
- B1b blocks B4/B7/B8; B2 blocks B3/B5; B4 blocks B5/`invalid_plan`; B6 blocks B7.

P0 — BASELINE
- Commit the pending chat-openwebui work exactly as it sits — markdown renderer pipeline, `text` beside `html`, message timestamps, `highlight.js` dependency, tests; plan in `tasks/plan-chat-openwebui.md`, todo in `tasks/todo-chat-openwebui.md` — together with the removal of the concluded `docs/PLANO-UI.md` and `docs/PLANO-UI-MELHORIAS.md`. There is no `docs/SPEC-chat-openwebui.md` and never was; the files under `tasks/` are the record. Edit none of it.
- Record SHA, server line count, protected-test hashes, complete `npm run check` output, and the exact inherited failing tests. That list is empty today — the suite is green — so the allowlist is born empty, and empty means zero failures at every later commit, not failures we have learned to tolerate.
- Run the literal PROVA command below before B0 and record output/exit. Halt if it is not `MISSING parseParticipants`, exit 1.
Acceptance: reproducible baseline and red proof; no B0–B9 behavior.

B0 — CONTRACT
- Add `parseParticipants` for at most four `{providerId,modelId,effort?,access?}` entries; preserve provider/model/effort/duplicate validation; missing access becomes repo; invalid access or seat five returns 400.
- Keep `parseReviewers`, `reviewers`, and `implementationReviewer` separate; replace only the participant call site.
- Server assigns brain seat 0 and participant seats 1–N; ignore client seat IDs.
- Carry seat/provider/model/effort/access through Claude, Codex, and `participant_status`.
- Add sole-source `normalizeMode`: valid explicit mode wins; absent mode maps `consensus === false` to chat and otherwise consensus; invalid mode returns 400. Planning invokes debate/model work but never implementation, review, or transfer.
Acceptance: fixed-title test asserts four accepted, five rejected, invalid access rejected, missing access repo, duplicates preserved, provider/model/effort propagated, client seat IDs ignored, server IDs correct, access emitted, mode precedence/fallback/400, and planning safety. Record post-B0 server-test hash.

B1a — PORTS
- Define `TurnRequest`, `TurnPorts`, and results.
- Inventory and port SSE ordering, persistence, elicitation, Claude/Codex, debate, proof, implementation/review, transfer, usage, attachments, cache, abort, success, failure, and cancellation.
- Add port-contract tests without changing production sequencing or the protected server test.
Acceptance: every external effect has explicit ownership.

B1b — EXTRACTION
- Move sequencing into `runTurn`; handler retains validation, normalization, ports, SSE transport, and HTTP lifecycle.
- Preserve ordering, errors, and aborts; never reread raw mode/consensus.
- Add fake-port tests for chat, consensus, planning safety, proof, implementation/review, elicitation, provider/partial failure, and cancellation.
Acceptance: protected test remains byte-identical; `<1400` server lines is secondary evidence only.

B2 — ACCESS
- Opinion uses reviewer policy without repository tools; repo uses rebuttal policy; repository instructions appear only for repo; preserve effort.
- Emit queued/running/done for every invoked seat; brain is seat 0/repo while tools are enabled; report real verdict/read counts and nullable unknown tokens.
Acceptance: tests prove policy, prompts, effort, status order, verdict, and reads.

B3 — EVIDENCE
- Store bounded evidence by round/seat; brain preparation is round 0; allow at most one eligible repo investigator per round.
- Other seats receive no repository tools and a 3,000-character `EVIDÊNCIA JÁ LEVANTADA` block; record actual tool events and exclude secrets.
- `EVIDÊNCIA_INSUFICIENTE:` grants next-round investigation.
- Before edits, record a fixed two-repo-participant turn’s shape/cost/unpriced rounds; repeat afterward. Different routing or unpriced rounds makes comparison inconclusive.
Acceptance: tests prove real single investigation, prompt reuse, insufficiency escalation, attribution, and bounds.

B4 — PLANNING
- Brain structures, participants analyze once without consensus syntax, and brain synthesizes `interaction kind:'plan_decision'`.
- Approve returns artifact without implementation; revise/redirect reopen with human text under bounds; retain backend legacy fallback.
Acceptance: tests prove analysis, decision, no implementation, and reopening.

B5 — CONTEXT
- Add bounded context entries with ID, conversation, kind, text, time, optional superseder, and event-sequence coverage; kinds are invariant/decision/refuted/next-step/frozen.
- Implement idempotent memory/SQLite storage; validated brain writes on closure/refutation; keep 40 live entries; superseded entries stay out of handoff; emit `context_ledger`.
Acceptance: tests cover store parity, entry 41, supersession, coverage, refutation, handoff, and idempotency.

B6 — TELEMETRY
- Allocate stable turn ID after validation; persist exactly once for accepted success, early failure, cancellation, or zero-round turn.
- Store mode, nullable cost/tokens, unpriced rounds, duration, rounds, outcome; missing Codex usage is null/unpriced.
- Emit one matching `task_cost` before closure; enforce memory/SQLite idempotency.
Acceptance: tests cover every terminal path, duplicate finalization, null versus zero, and usage-subtotal equality.

B7 — ESCALATION
- Accept optional fallback provider/model/effort; reject incompatible cross-runtime fallback.
- Trigger once after round-three divergence, proof refutation, or two consecutive invalid planning rounds; emit source/target and use fallback on the next eligible brain call.
Acceptance: tests prove one event and the actual following provider/model/effort invocation.

B8 — SKILLS
- Define trusted ID/label/stage/instruction skills; stages are research/planning/implementation/review/investigation; add `GET /api/skills`.
- Accept at most eight distinct IDs; reject unknown/excessive selections; resolve server instructions only into their declared stage.
Acceptance: tests cover catalog, validation, stage isolation, and rejection of client-authored skill instructions.

B9 — FRONTEND
- Send participants without seat IDs; align access defaults; send mode/fallback; remove `consensus`; replace mocks with `/api/skills`.
- Correlate status by server seat ID; consume participant status, context ledger, task cost, escalation, and plan decision.
- Add request, collision, planning, skill, and all-event mocked-SSE tests; make no new backend behavior.
Acceptance: frontend build and repository checks pass under the frozen baseline.

PROVA: From the repository root run `npx tsc -p tsconfig.test.json && node --input-type=module -e "const m=await import('./.test-dist/web-protocol.js'); if(typeof m.parseParticipants!=='function'){console.log('MISSING parseParticipants');process.exit(1)} console.log('parseParticipants ok')" && node --test --test-name-pattern "participant contract reaches server with four seats and access" .test-dist/web-server.test.js`. Node 22 and npm only — the toolchain `AGENTS.md` mandates; no `bun` in any gate. TODAY it prints `MISSING parseParticipants` and exits 1; this is the recorded failure, and the behavioral test never runs. AFTER B0 it prints `parseParticipants ok`, then the named test passes — `# pass 1`, `# fail 0`, the rest skipped by the pattern — and exits 0. The named test enforces every B0 invariant above and exercises the server call site, so a comment, dead export, or permissive stub cannot pass.
