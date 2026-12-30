# PROJECT_SPEC.md — AI Collaborative Creation Platform (SyncCanvas)

## 1. Overview & problem statement

**Category:** Realtime Systems / Local-First Collaborative Software  
**One-line summary:** A shared multiplayer canvas for documents, diagrams, and visual planning that keeps edits in sync across flaky or offline connections while AI operates directly on the live canvas objects.

**The problem:** Most student whiteboard clones use naive WebSocket broadcasting ("last write wins") and require a continuous server connection. The moment two users edit the same card simultaneously—or one drops off Wi-Fi and edits offline—state diverges, overwrites happen, and the board corrupts. Furthermore, generic "chat sidebar" AI wrappers only return text instead of reading, generating, linking, and mutating structured objects inside the workspace.

**Target outcome:** A production-style, local-first collaborative canvas where:
* Changes apply locally in under 100 ms regardless of network health.
* Offline peers reconnect and deterministically converge to the exact same state via CRDTs (Conflict-free Replicated Data Types).
* AI reads the live scene graph and produces structured board mutations (roadmaps, new linked nodes, architecture explanations, summaries, and extracted tasks).

---

## 2. Exact blueprint requirements

### What you actually build (8 core deliverables)
1. **Infinite canvas + structured objects** — pan/zoom viewport hosting typed nodes (sticky notes, diagram shapes, document cards, group frames) and directed connectors/links.
2. **Multiplayer cursors and presence** — live named cursors, active collaborator avatars, and viewport/editing indicators.
3. **Comments and selections** — live remote selection outlines plus anchored comment threads on canvas objects.
4. **CRDT-based synchronization** — automatic conflict-free merging without central locking via Yjs.
5. **Offline edits + reconnection** — full editing while disconnected, persisted locally, synced and merged cleanly on reconnect.
6. **Version history and snapshots** — point-in-time saved states with preview and safe restore.
7. **Permissions / shared spaces** — authenticated workspaces/boards with role-based access control (owner, editor, viewer) and shareable invites.
8. **Diagram + document primitives** — reusable building blocks combining flowchart/architecture diagram nodes with inline rich-text/markdown document cards.

### Where AI earns its place (5 workflows)
1. **Sticky notes -> roadmap** — clusters messy brainstorming notes and converts them into a phased, connected roadmap on the canvas.
2. **Diagram -> architecture explanation** — traverses selected/all nodes and edges to produce a clear technical walkthrough (components, flow, risks, bottlenecks).
3. **Prompt -> new canvas nodes / links** — natural-language prompt generates structured nodes and edges directly on the canvas (comparable to n8n-style workflow generation).
4. **Canvas-wide semantic summary** — indexes canvas object text into vector embeddings to summarise themes, decisions, and open questions across large boards.
5. **Structured extraction to implementation tasks** — extracts actionable engineering tasks (title, description, priority, dependencies, acceptance criteria) from board content as structured JSON/task cards.

### Blueprint evaluation metrics ("Measure It")

| Metric target | Meaning |
| :--- | :--- |
| **3+ clients** | Editing the **same object** concurrently with zero data loss or permanent divergence |
| **Offline -> reconnect** | Edits made offline converge deterministically after reconnecting |
| **< 100 ms** | Local-first UI feedback (optimistic local mutation latency before network ack) |
| **1000s objects** | Stress test keeping pan/zoom, dragging, and sync responsive with thousands of objects |

### Killer demo
> "Open the same canvas on three machines. Disconnect one, edit from all three, reconnect and show deterministic convergence. Then ask AI to transform the board into a roadmap."

### Resume showcase line
> *Built a local-first AI collaborative creation platform using React, TypeScript, Yjs CRDTs, WebSockets, Redis Pub/Sub, and PostgreSQL/pgvector—supporting offline editing with deterministic multi-client convergence, sub-100 ms local UI feedback, role-based shared spaces, version snapshots, and schema-validated AI workflows that convert raw boards into roadmaps, architecture explanations, and actionable tasks.*

---

## 3. Formal requirements (ID-mapped for implementation)

### Functional requirements
* **FR-1 (Auth & workspaces):** Sign up/login, create shared workspaces, create/rename/delete boards, invite collaborators via link or email with `owner | editor | viewer` roles.
* **FR-2 (Infinite canvas & primitives):** Smooth pan/zoom, minimap, snap-to-grid, multi-select, undo/redo (per-user via Yjs `UndoManager` so User A undoing doesn't revert User B's edit), and five core primitives: `sticky_note`, `diagram_node`, `doc_card`, `frame_group`, and `edge`.
* **FR-3 (Live presence & selections):** Broadcast throttled cursor coordinates (`x, y` in canvas coordinates), display active user badges, show which object each remote peer has selected, and render remote typing/dragging indicators.
* **FR-4 (Comments):** Attach threaded comments (create, reply, resolve/reopen) anchored to specific node IDs or canvas coordinates; sync in real time and persist to the database.
* **FR-5 (CRDT sync & offline mode):** All canvas state mutations write first to a local `Y.Doc` backed by IndexedDB. Disconnecting the network (or closing/reopening the tab offline) preserves every edit and merges deterministically upon WebSocket reconnection.
* **FR-6 (Version history & snapshots):** Automatic periodic snapshots plus manual named checkpoints storing serialized Yjs state updates (`BYTEA`). Users can inspect snapshot metadata/diff counts and restore a snapshot as a new collaborative state (applied safely via Yjs update so online clients converge without corrupting sync).
* **FR-7 (AI action preview & apply):** Every AI workflow that creates or rearranges canvas items returns validated JSON matching a strict Zod schema and renders as a **reviewable preview/diff** (accept, reject, or apply as a single undoable transaction) so AI never silently destroys a user's board.
* **FR-8 (Semantic indexing & search):** Board content (sticky text, node labels/notes, doc card markdown, comments) is incrementally chunked and embedded for fast canvas-wide semantic search and grounding of AI summaries.

### Non-functional requirements
* **NFR-1 (Local-first speed):** Canvas object drag, text edit, and node creation reflect locally in `< 100 ms` (p95) independent of network RTT.
* **NFR-2 (Scale target):** Smooth interaction and live sync with `1,000+` canvas objects (nodes + edges) via React Flow's fine-grained store subscriptions and memoised custom node components.
* **NFR-3 (Horizontal real-time sync):** Multiple Hocuspocus backend instances stay consistent over Redis Pub/Sub so two clients connected to different server instances edit the same board seamlessly.
* **NFR-4 (Security & authorisation):** Because Yjs itself does not provide Byzantine fault tolerance or built-in auth, every WebSocket connection and HTTP endpoint must authenticate the caller and enforce workspace role permissions server-side (read-only enforcement for `viewer` connections).
* **NFR-5 (Reproducibility):** Full stack (PostgreSQL + `pgvector`, Redis, API + Hocuspocus server, React frontend) runs locally via Docker Compose on WSL/Linux/macOS with zero paid-tier lock-in.

---

## 4. Tech stack (video baseline vs committed implementation)

| Layer | Video pill | Committed choice | Why this pick |
| :--- | :--- | :--- | :--- |
| **Frontend canvas** | React, TypeScript, Canvas/SVG | React 18/19 + TypeScript + `@xyflow/react` **`13.1.0`** + Tailwind CSS | React Flow 13 ships split internal stores, `useNode`/`useEdge` fine-grained subscriptions, React Compiler compilation, and `changeParentNode` grouping—giving SVG/DOM rich cards, sticky notes, inline doc editing, handles, and 1,000+ node performance without reinventing hit-testing. |
| **CRDT engine** | Yjs/CRDT | `yjs` **`13.6.33`** + `y-protocols` | Mature MIT-licensed CRDT providing `Y.Map`, `Y.Array`, and `Y.Text` with deterministic merging and built-in awareness protocol formats. |
| **Offline persistence** | Offline edits | `y-indexeddb` | Persists the local `Y.Doc` directly in browser IndexedDB so edits survive disconnects and reloads before syncing back. |
| **Realtime server** | Node.js, WebSockets | `@hocuspocus/server` **`4.11.0`** (Node.js 22+) + Express REST API | Dedicated Yjs WebSocket backend with authentication hooks, lifecycle events, connection queueing limits, and pluggable persistence extensions. |
| **Pub/Sub scaling** | Redis Pub/Sub | Redis + `@hocuspocus/extension-redis` **`4.11.0`** | Broadcasts Yjs document updates and awareness across multiple server instances, plus distributed store locks (`lockTimeout`) and initial-sync consistency (`awaitInitialSyncTimeout`). |
| **Database & persistence** | MongoDB | PostgreSQL 15+ + `@hocuspocus/extension-database` **`4.11.0`** | Clean ACID storage for users, RBAC permissions, board metadata, comments, binary Yjs state (`BYTEA`), and append-only snapshots via Hocuspocus's generic database persistence hook. |
| **Vector search** | Vector Search | `pgvector` (**`1.0.0`**, HNSW cosine index) | Keeps vector embeddings alongside board metadata with exact/ANN search and `JOIN`-based tenant/workspace filtering (use latest release + HNSW). |
| **AI & embeddings** | LLM APIs | Groq (structured fast generation) + Gemini `gemini-embedding-001` | Fast structured JSON output for canvas mutations plus free-tier embeddings—reusing the exact provider setup already working in your local environment. |

---

## 5. System architecture

```text
+------------------------------------------------------------------------+
| Browser Client (React + TypeScript + @xyflow/react 13)                 |
|                                                                        |
|  +-----------------+   +--------------------+   +-------------------+  |
|  | Canvas UI Layer |<--|  Y.Doc (In-Memory) |<--| Y.UndoManager     |  |
|  | Nodes / Edges / |   |  Y.Map nodes/edges |   | (per-user scope)  |  |
|  | Cursors / Docs  |   |  Y.Text rich text  |   +-------------------+  |
|  +--------+--------+   +-----+--------+-----+                          |
|           |                  |        |                                |
|  Awareness (throttled)  Local writes  Sync binary frames               |
|  (cursor, selection)    (<100ms)      (when online)                    |
|           |                  |        |                                |
|           |                  v        |                                |
|           |           +--------------+                                 |
|           |           | y-indexeddb  | (Survives offline/reload)       |
|           |           +--------------+                                 |
+-----------+---------------------------+--------------------------------+
            |    WebSocket (JWT auth)   |
            v                           v
+------------------------------------------------------------------------+
| Load Balancer / Reverse Proxy (local nginx/compose scales 2 instances) |
+--------------------+--------------------------+------------------------+
                     |                          |
                     v                          v
     +------------------------------+  +------------------------------+
     | Hocuspocus Instance A (:1234)|  | Hocuspocus Instance B (:1235)|
     | Auth + RBAC + ReadOnly gate  |  | Auth + RBAC + ReadOnly gate  |
     +--------------+---------------+  +---------------+--------------+
                    |        Redis Pub/Sub             |
                    +---------------+------------------+
                                    | (Updates, awareness, store lock)
                                    v
+------------------------------------------------------------------------+
| Express API (:4000) & AI Orchestrator                                  |
|  - Auth / Workspaces / RBAC / Comments / Snapshot Restore / Exports    |
|  - AI Endpoints (Zod-validated JSON graph patches + RAG retrieval)     |
|  - Debounced Embedding Worker --> Gemini embeddings                    |
+-------------------------------+----------------------------------------+
                                |
                                v
+------------------------------------------------------------------------+
| PostgreSQL 15+ with pgvector                                           |
|  - users, workspaces, workspace_members, boards, board_permissions     |
|  - board_yjs_docs (BYTEA), board_snapshots (BYTEA), comments, ai_runs  |
|  - board_embeddings (vector + workspace_id/board_id metadata + HNSW)   |
+------------------------------------------------------------------------+
```

### Key architectural invariants
1. **Single source of truth for canvas state:** Yjs `Y.Doc` owns live nodes, edges, z-index/order, group hierarchy, and document text. React Flow renders a derived view of `Y.Doc` rather than pushing conflicting REST `PATCH` calls on drag.
2. **Throttled ephemeral vs durable state:** Cursors, remote selections, and drag previews travel **only** over Yjs Awareness (in memory + Redis Pub/Sub, never saved to Postgres). Node positions, text, and edges persist to the durable `Y.Doc`.
3. **High-frequency text merging:** Sticky note content and doc card bodies use nested `Y.Text` inside the node's `Y.Map` (not plain overwritten strings), so two users typing in the same card concurrently merge character-by-character cleanly.
4. **Server-side permission gating:** Read-only viewers get `readOnly: true` inside Hocuspocus's `onAuthenticate` hook so unauthorized mutations are rejected even if someone tampers with client code.
5. **Non-destructive AI edits:** AI never overwrites `Y.Doc` directly from the backend without user confirmation. It returns a validated patch (`addNodes`, `updateNodes`, `addEdges`, `removeEdges`, or `explanation`), which the client previews and applies inside a single `doc.transact()` origin (one click to undo).

---

## 6. CRDT & relational data schemas

### A. Yjs `Y.Doc` layout (one document per board: `board:<boardId>`)
* `nodes` (`Y.Map<nodeId, Y.Map>`):
  * `id`, `type` (`sticky | diagram | doc | frame`), `parentId` (nullable), `position` (`{ x, y }`), `width`, `height`, `style` (colour, shape, border), `zIndex`, `createdBy`, `updatedAt`
  * `title` (`Y.Text`)
  * `body` (`Y.Text`) — plain text for stickies, Markdown for doc cards
  * `meta` (`Y.Map`) — optional status/priority/tags for roadmap and task cards
* `edges` (`Y.Map<edgeId, Y.Map>`):
  * `id`, `source`, `target`, `sourceHandle`, `targetHandle`, `label` (`Y.Text`), `kind` (`flow | dependency | roadmap`)
* `meta` (`Y.Map`):
  * `title`, `schemaVersion`

**Awareness state (ephemeral, per connected tab):**
* `user`: `{ id, name, colour, role }`
* `cursor`: `{ x, y } | null`
* `selectedNodeIds`: `string[]`
* `editingNodeId`: `string | null`

### B. PostgreSQL relational schema
* `users`: `id (UUID PK)`, `email (UNIQUE)`, `name`, `password_hash`, `avatar_colour`, `created_at`
* `workspaces`: `id (UUID PK)`, `name`, `owner_id (FK users)`, `created_at`
* `workspace_members`: `workspace_id`, `user_id`, `role ('owner' | 'editor' | 'viewer')`, `joined_at` (`PK(workspace_id, user_id)`)
* `boards`: `id (UUID PK)`, `workspace_id (FK)`, `title`, `share_token (UNIQUE nullable)`, `share_role ('viewer' | 'editor' | null)`, `created_by`, `created_at`, `updated_at`
* `board_yjs_docs`: `board_id (PK FK boards)`, `state (BYTEA)`, `updated_at`
* `board_snapshots`: `id (UUID PK)`, `board_id (FK boards)`, `label`, `kind ('auto' | 'manual' | 'pre_restore')`, `state (BYTEA)`, `object_count (INT)`, `created_by`, `created_at`
* `comments`: `id (UUID PK)`, `board_id (FK)`, `parent_id (nullable FK comments)`, `node_id (nullable TEXT)`, `anchor_x (FLOAT)`, `anchor_y (FLOAT)`, `author_id (FK users)`, `body (TEXT)`, `resolved (BOOL)`, `created_at`
* `board_embeddings`: `id (UUID PK)`, `workspace_id`, `board_id`, `object_id`, `object_type`, `content_text`, `content_hash (TEXT)`, `embedding (vector)`, `updated_at` — indexed with HNSW cosine distance + B-tree on `board_id` (skip re-embedding when `content_hash` is unchanged).
* `ai_runs`: `id (UUID PK)`, `board_id`, `user_id`, `action_type`, `prompt`, `input_object_count`, `output_json (JSONB)`, `applied (BOOL)`, `latency_ms`, `created_at`

---

## 7. API & WebSocket contract

### WebSocket (Hocuspocus)
* `ws://localhost:1234` (document name: `board:<boardId>`)
  * Client sends JWT token (plus optional `shareToken`) during auth handshake.
  * Server verifies membership/share permission, returns `readOnly` context for viewers, streams Yjs sync + awareness frames via Redis Pub/Sub, and debounces writes to `board_yjs_docs`.

### REST API (Express, prefix `/api/v1`)
| Endpoint | Purpose | Access |
| :--- | :--- | :--- |
| `POST /auth/register`, `POST /auth/login`, `GET /auth/me` | Account auth (JWT / HTTP-only cookie) | Public / Auth |
| `GET/POST /workspaces`, `POST /workspaces/:id/members` | Workspace creation & role invites | Owner / Member |
| `GET/POST /workspaces/:id/boards`, `GET/PATCH/DELETE /boards/:id` | Board CRUD & share-link settings | Role-gated |
| `GET /boards/:id/snapshots`, `POST /boards/:id/snapshots` | List & create manual checkpoint | Viewer / Editor |
| `POST /boards/:id/snapshots/:sid/restore` | Create safety backup & apply snapshot update | Editor / Owner |
| `GET/POST /boards/:id/comments`, `PATCH /comments/:cid` | Threaded anchored comments & resolve | Viewer / Editor |
| `POST /boards/:id/ai/sticky-to-roadmap` | Cluster sticky notes into phased roadmap graph patch | Editor |
| `POST /boards/:id/ai/explain-architecture` | Explain selected/full diagram flow & risks | Viewer+ |
| `POST /boards/:id/ai/prompt-to-nodes` | Generate new nodes & edges from natural-language prompt | Editor |
| `POST /boards/:id/ai/summary` | Canvas-wide semantic summary grounded via `pgvector` | Viewer+ |
| `POST /boards/:id/ai/extract-tasks` | Structured engineering tasks JSON + optional task cards | Viewer+ / Editor |
| `GET /boards/:id/search?q=...` | Semantic search over board objects via `pgvector` | Viewer+ |
| `GET /health` | Liveness/readiness check (Postgres + Redis) | Public |

---

## 8. Verification, stress-test & killer demo plan

1. **Same-object concurrency test (3+ clients):** Run 3 browser sessions (or two Hocuspocus instances behind a proxy to also prove Redis Pub/Sub works). Simultaneously drag, recolour, and type different characters into the **same** sticky note and doc card. Confirm zero lost updates and identical state hashes across all 3 clients (`Y.encodeStateVector` / canonical JSON equality).
2. **Offline edit + deterministic convergence:** Disconnect Client C (browser DevTools Offline / kill its WebSocket). While C is offline, Clients A & B add nodes, delete an edge, and edit shared card X. Meanwhile Client C moves card X, appends text to card X, and adds sticky notes. Reconnect C and assert:
   * All 3 clients converge to the exact same canonical object graph.
   * No duplicate nodes or phantom edges remain.
   * Reloading C while still offline retains C's unsynced edits from IndexedDB.
3. **Local-first latency check (`< 100 ms`):** Instrument pointer-down -> rendered React frame and `Y.Doc` local update apply time via `performance.now()`. Report p50/p95 in a reproducible script/HUD both online and with simulated 300 ms network throttle.
4. **1,000+ objects stress test:** Ship a seed/benchmark script that populates a board with `1,500` nodes and `1,200` edges, verifies pan/zoom FPS, checks initial CRDT load/sync payload size, and tests mutation propagation latency across clients when one node is edited or deleted.
5. **AI & RBAC sanity checks:** Confirm viewers cannot mutate via WebSocket or call mutating AI endpoints (`403`), confirm prompt-to-nodes rejects malformed LLM output via Zod retry/fallback, and confirm applying an AI roadmap can be reverted cleanly with a single Undo (`Ctrl+Z`).

---

## 9. Scope boundaries (MVP vs stretch)

**In scope (must ship):**
* Auth + workspaces + `owner/editor/viewer` roles + share links
* React Flow 13 infinite canvas with `sticky`, `diagram`, `doc`, `frame`, `edge`
* Yjs CRDT + `y-indexeddb` offline sync + Hocuspocus multi-instance Redis Pub/Sub
* Live cursors, remote selections, anchored comment threads
* Manual + automatic version snapshots with safe restore
* All 5 AI workflows with Zod schema validation & preview-before-apply UI
* `pgvector` semantic indexing/search + automated convergence/1,000+ object benchmarks

**Out of scope for v1 (avoid scope creep):**
* Native mobile apps, video/audio calling inside boards, full Figma bezier vector pen tools, end-to-end encryption (E2EE) of Yjs payloads, S3 image/PDF file uploads (optional post-v1 stretch).

---

## 10. Suggested monorepo structure

```text
synccanvas/
├── docker-compose.yml            # postgres (pgvector), redis, api, ws-1, ws-2, web
├── PROJECT_SPEC.md
├── packages/
│   └── shared/                   # Zod schemas, CRDT field keys, AI graph patch types
├── apps/
│   ├── web/                      # Vite + React + TypeScript + @xyflow/react 13 + Tailwind
│   │   ├── src/canvas/           # Custom nodes (Sticky, Diagram, Doc, Frame), edges, overlays
│   │   ├── src/collab/           # Y.Doc factory, HocuspocusProvider, IndexeddbPersistence, Awareness
│   │   ├── src/components/       # Toolbar, PresenceBar, CommentsPanel, SnapshotDrawer, AIModal
│   │   └── src/hooks/            # useYjsNodes, useAwareness, useOfflineStatus, useLatencyMetrics
│   ├── realtime/                 # @hocuspocus/server + extension-redis + extension-database
│   └── api/                      # Express REST API, Auth/RBAC, Postgres/pgvector, AI orchestrator
└── scripts/
    ├── seed-stress-board.ts      # Generates 1,500+ nodes & 1,200+ edges for benchmark
    └── test-convergence.ts       # Automated 3-client offline/online Yjs convergence test
```