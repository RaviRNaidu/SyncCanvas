# SyncCanvas

Whiteboards are most useful during a design discussion, but a dropped connection can leave a teammate with a stale view or lost edits. SyncCanvas keeps an engineering canvas editable offline, merges changes across realtime replicas, and lets the team inspect and restore checkpoints. Its Copilot turns board context into roadmaps, diagrams, summaries, and tasks that collaborators review before applying.

## Architecture

```mermaid
flowchart LR
  Web["React 19 · React Flow 13"]
  Local["Y.Doc · IndexedDB"]
  API["Express REST · JWT / RBAC"]
  WS1["Hocuspocus 4 · ws-1 :1234"]
  WS2["Hocuspocus 4 · ws-2 :1235"]
  Redis["Redis Pub/Sub · store locks"]
  Pg["PostgreSQL · pgvector"]
  Gemini["Gemini · 768-d embeddings"]
  Groq["Groq · structured responses"]
  Web <--> Local
  Web <--> API
  Local <-->|Yjs + awareness| WS1
  Local <-->|Yjs + awareness| WS2
  WS1 <--> Redis
  WS2 <--> Redis
  WS1 <--> Pg
  WS2 <--> Pg
  API -->|Scoped board commands| WS1
  API <--> Pg
  API --> Gemini
  API --> Groq
```

The Yjs document owns the graph. IndexedDB saves local edits before network sync. Hocuspocus checks workspace or share-link permissions, enforces read-only viewers, and broadcasts updates and transient presence through Redis. PostgreSQL stores binary board state, snapshots, anchored comments, AI audit records, and a cosine HNSW index. Restore saves a safety checkpoint and changes the live graph in one Yjs transaction.

## Local quickstart

Use Node.js 22.12+, npm, and Docker Compose. Copy `.env.example` to `.env`, then generate a local session secret. The command prints no secret.

```sh
node -e "const fs = require('node:fs'); const file = '.env'; if (!/^\s*JWT_SECRET\s*=/m.test(fs.readFileSync(file, 'utf8'))) fs.appendFileSync(file, '\nJWT_SECRET=' + require('node:crypto').randomBytes(32).toString('hex') + '\n')"
npm ci
docker compose up -d --wait postgres redis
npm run db:migrate
docker compose up -d --build --wait ws-1 ws-2
npm run dev
```

Use `npm.cmd` if PowerShell blocks `npm.ps1`. Register at <http://127.0.0.1:5173/register>, then create a workspace and board. **Members** adds existing accounts by email. **Share & settings** creates viewer or editor links. An editor link requires a signed-in account. Check service health at <http://127.0.0.1:5173/status>.

| Setting | Default behavior |
| --- | --- |
| `AI_DRY_RUN` | `true`. Deterministic workflows run without network calls. Set `false` and configure `GROQ_API_KEY` for live generation. |
| `GROQ_MODEL` | `openai/gpt-oss-120b`. Configure a Groq model with JSON Schema output support. |
| `EMBEDDINGS_DISABLED` | `true`. Search uses keywords. Set `false` and configure `GEMINI_API_KEY` to enable incremental semantic indexing and retrieval. |
| `AUTO_SNAPSHOT_INTERVAL_MS` | `600000`. Changed boards get an automatic checkpoint after the interval has elapsed since the last snapshot. Retains 30 automatic checkpoints per board. |
| `REALTIME_INTERNAL_URL` | `http://127.0.0.1:1234`. The API uses this replica for live graph reads and snapshot commands. |
| `VITE_WS_URL` | Defaults to port 1234 on the browser hostname. Use `wss://` when serving the app over HTTPS. |

### API credentials and models

Set these values in your local `.env` file. The project includes `.env.example` as a safe template.

| Variable | Purpose |
| --- | --- |
| `GROQ_API_KEY` | Authenticates requests to Groq for all five Copilot workflows. The default model is `openai/gpt-oss-120b`, configurable with `GROQ_MODEL`. |
| `GEMINI_API_KEY` | Authenticates Google Gemini embedding requests for indexing board text and semantic search queries. SyncCanvas uses `gemini-embedding-001`, requests 768 dimensions, and L2-normalizes vectors before storing or searching them. |
| `JWT_SECRET` | Signs and verifies account sessions and short-lived realtime and internal service tickets. Generate a unique local value using the quickstart command. |
| `POSTGRES_USER`, `POSTGRES_PASSWORD` | Authenticate the API and realtime services to the local PostgreSQL database. |

Both external AI services are disabled by default. To enable them, set `AI_DRY_RUN=false` and `EMBEDDINGS_DISABLED=false` alongside the corresponding credentials. Gemini indexes changed content incrementally and uses SHA-256 hashes to skip unchanged text.

### API overview

Routes use the `/api/v1` prefix. Authentication supports an HTTP-only session cookie and bearer tokens. Board access follows workspace and share-link permissions.

| Area | Endpoints |
| --- | --- |
| Health and accounts | `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Workspaces and boards | `GET/POST /workspaces`, `GET/POST /workspaces/:id/members`, `PATCH/DELETE /workspaces/:id/members/:userId`, `GET/POST /workspaces/:id/boards`, `GET/PATCH/DELETE /boards/:id` |
| Comments and history | `GET/POST /boards/:id/comments`, `PATCH /comments/:cid`, `GET/POST /boards/:id/snapshots`, `GET /boards/:id/snapshots/:sid`, `POST /boards/:id/snapshots/:sid/restore` |
| Search | `GET /boards/:id/search?q=...`, `POST /boards/:id/search/reindex` |
| Copilot | `POST /boards/:id/ai/sticky-to-roadmap`, `/explain-architecture`, `/prompt-to-nodes`, `/summary`, `/extract-tasks` under the same AI path. `GET /boards/:id/ai/runs` lists audit records and `POST /boards/:id/ai/runs/:runId/mark-applied` records acceptance. |

## Copilot, search, and history

- Press **Ctrl/Cmd+K** to search the current board by concept or keyword, then select a result to focus its card. The indexer queues a debounced job on board save and skips objects with unchanged SHA-256 content hashes. **Refresh search index** queues an editor-initiated refresh. The index uses normalized 768-dimensional Gemini vectors and filters by workspace and board.
- **Copilot** offers Sticky Notes → Roadmap, Explain Architecture, Prompt → Nodes, Summarize Board, and Extract Tasks. To run with a subset, select canvas cards first and enable **Selected nodes only**. Inspect proposed cards and links, then **Apply to Canvas** or **Discard**. Apply uses a single undoable edit. Viewers with an account can inspect explanations, summaries, and tasks. Editors can insert linked task cards.
- **History** saves named checkpoints, compares a snapshot with the current graph or another checkpoint, and restores a version for everyone. A **Before restore** entry preserves the prior graph. If a new edit arrives during backup, restore returns a conflict and leaves that edit in place.
- **Comments** anchors threads to cards or canvas coordinates. Workspace viewers can comment and signed-out link visitors can read. The panel polls every 2.5 seconds. Resolve a thread to remove its unresolved pin.

## Measured benchmark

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

The numbers above are from a local two-replica run using 40 measured edits after five warm-ups. The propagation measurement ends when the remote Y.Doc receives the edit. Use the canvas **Latency** HUD for action-to-frame p50/p95 and browser DevTools Performance for pan and zoom rendering. See [measurement details](docs/benchmarks.md).

```sh
npm run typecheck
npm run build
npm test
npm run test:convergence
npm run bench:stress
```

With both replicas running, convergence exercises three authenticated clients in online and disconnected phases and compares canonical graph hashes. The stress script writes `docs/benchmarks.md` and cleans up its test workspace by default. To keep a seeded board in the dashboard, set `STRESS_BOARD_OWNER_EMAIL` to an existing account before running it. Tests use deterministic AI and mocked embeddings.

## Three-machine killer demo

1. Start the stack on Machine A. To keep development listeners on loopback, run the following command on Machines B and C. The host needs an SSH server. If all three sessions run on one machine, use separate browser profiles and skip the tunnel.

   ```sh
   ssh -N -L 5173:127.0.0.1:5173 -L 1234:127.0.0.1:1234 -L 1235:127.0.0.1:1235 user@dev-host
   ```

2. Register separate accounts. On A, create the board and invite B and C as editors. Open `http://127.0.0.1:5173/boards/<board-id>?ws=1234` on A and the same URL with `?ws=1235` on B and C. Use **Online • Synced** and the avatar stack to confirm the three sessions are present.
3. Create a shared Sticky (card X), a Doc, a Diagram, and a connection. On all three machines, simultaneously drag card X, recolour it, and type different short phrases into its body. Check that the text merges. Pan and zoom on B while A moves the pointer to see the remote cursor remain in canvas coordinates.
4. On C choose **Simulate Offline**. A and B add cards, delete the old edge, and type different text into card X. C moves and edits the same card and adds two stickies. Wait for **Local Saved** on C and confirm those stickies are visible only there.
5. Click **Reconnect** on C. Check all three copies for every new sticky and phrase, one copy of each object, and no deleted edge. For a full offline reload, serve the production build with `npm run preview -w @synccanvas/web` after building, open the board online first, then use browser DevTools Offline. Reopen the same board URL while offline to check IndexedDB persistence.
6. On A, select the stickies, open **Copilot**, choose **Sticky Notes → Roadmap**, and enable **Selected nodes only**. Review the phases, grouping frames, and links. Apply once and watch both peers receive the batch. Press **Ctrl/Cmd+Z** once to remove it while keeping the other collaborators' edits.
7. Save a named checkpoint, edit a card, compare the snapshot under **Inspect**, and restore it while both peers stay connected. Verify the **Before restore** checkpoint contains the replaced state.
