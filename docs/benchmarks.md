# SyncCanvas stress benchmark

Measured 2026-12-30T10:13:33.133Z with Node v24.22.0 on win32 x64 (16 logical CPUs). Both realtime replicas, PostgreSQL, Redis, and the clients ran on the same machine.

<!-- benchmark-results:start -->
| Measurement | Result |
| --- | ---: |
| Nodes | 1,500 |
| Edges | 1,200 |
| Encoded Yjs update | 986,378 bytes |
| Yjs encode time | 38.53 ms |
| Initial sync to fresh client on second replica | 495.22 ms |
| Cross-replica single-node edit p50 | 5.86 ms |
| Cross-replica single-node edit p95 | 6.33 ms |
<!-- benchmark-results:end -->

Reproduce with `npm run bench:stress` after starting both Compose replicas and running migrations.

Initial sync includes the Hocuspocus handshake and graph delivery to an empty Y.Doc on port 1235. Mutation latency runs from the start of a local Yjs edit on port 1234 to observation on port 1235, using 40 sequential measured edits after 5 warm-ups. The benchmark measures CRDT and replica transport. Use the in-app Latency HUD to measure browser rendering.

## Live provider smoke test

Measured 2026-12-30 at 10:37 UTC on a disposable board with four sticky notes and two connected diagram nodes. The runner used both local realtime replicas. It removed the fixture after checking the audit rows. Existing stress-board data and the stress benchmark table were left intact.

| Check | Result | Wall time | Observed response or state |
| --- | --- | ---: | --- |
| Initial incremental reindex | PASS | 1,267.56 ms | HTTP 202 followed by six stored vectors. Each had 768 dimensions and a 64-character SHA-256 content hash. L2 norms ranged from 0.9999999933287987 to 0.9999999997859745. |
| Immediate unchanged reindex | PASS | 20.05 ms | HTTP 202. All six hashes and row write timestamps matched the first pass. Zero Gemini requests. |
| Semantic search | PASS | 455.33 ms | HTTP 200, `{ mode: "semantic", hits: [...] }`. Three hits. The top hit was the expected sticky, **Kafka dead-letter queue**, with cosine similarity 0.8199591636657715. |
| Sticky Notes → Roadmap | FAIL | 2,568.37 ms | Groq HTTP 200. The application rejected the response and returned HTTP 502 with an error object. No validated graph patch was returned. |
| Apply and single-step Undo | SKIP | — | The roadmap call produced no applicable preview. |
| Explain Architecture | PASS | 1,284.15 ms | HTTP 200 and shared Zod validation passed. The response contained `overview: string`, `components: [{ nodeId, description }]` for Order API and Payment worker, and arrays for `flow`, `risks`, `bottlenecks`, and `recommendations`. |
| `ai_runs` recording | PASS | 7.54 ms | Both live attempts had audit rows. Neither was applied. |

| Audit action | State | `latency_ms` | `applied` |
| --- | --- | ---: | --- |
| `sticky-to-roadmap` | Error | 2,546 | `false` |
| `explain-architecture` | Validated result | 1,267 | `false` |

Reindex times cover the API acceptance plus a direct run of its production indexer on the isolated fixture. The normal background queue delay is excluded. Provider requests were capped at one Gemini document batch of six texts, one Gemini query, one Groq roadmap request, and one Groq architecture request. The cap blocked a second Groq attempt for the rejected roadmap. No live calls were made for Prompt → Nodes, Summarize Board, or Extract Tasks.

The separate local canvas regression passed all four tests. Its synthetic AI proposal was undone in one step while preserving a collaborator's edit. That result covers the Undo path with a valid proposal. Live roadmap Undo remains unverified.

### Follow-up live verification

On a new disposable four-sticky board, a diagnostic response passed Zod but failed graph validation because a card's `parentId` did not identify a newly added top-level frame. The prior response was removed with its fixture, so its precise failure cannot be established. After clarifying node, parent, edge, and phase requirements in the prompt, the following calls were measured. The local cross-replica benchmark p95 above remains **6.33 ms**.

| Live workflow | Result | HTTP wall time | Audit latency | Applied |
| --- | --- | ---: | ---: | --- |
| Sticky Notes → Roadmap | PASS, one provider request | 3,315 ms | 3,286 ms | true |
| Prompt → Nodes | PASS, one provider request | 2,950 ms | 2,919 ms | false |
| Summary | PASS, one provider request | 583 ms | 561 ms | false |
| Extract Tasks | FAIL, one provider request | 81 ms | 65 ms | false |

The roadmap response passed the shared Zod schema and produced eight nodes and six edges. The board stayed unchanged during preview. Applying the patch and invoking Undo once restored the original graph, which was then confirmed persisted. The audit records acceptance and therefore remains applied after Undo. Extract Tasks returned HTTP 502 and its audit row recorded an error. The disposable board and accounts were removed.

### Extract Tasks follow-up

A diagnostic request against four synthetic notes returned Groq HTTP 200 and four valid tasks. The earlier failed fixture had been removed, so its upstream response and exact cause could not be recovered. The original request advertised an optional graph patch despite instructing the model to omit it. The generation schema now requests only the task list and the server constructs the patch before validating the complete shared response.

The subsequent live API call passed with one Groq request, HTTP 200, **1,664 ms** wall time and **1,643 ms** audit latency. Four tasks produced four card additions and zero edges. The preview left the board unchanged. Applying the patch and one Undo restored the original persisted board. The audit recorded `applied: true` after acceptance. The disposable board was removed. Preview and insertion were verified through the API and the canvas transaction helper.
