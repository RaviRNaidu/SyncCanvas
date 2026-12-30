import { hostname } from "node:os";
import { randomUUID } from "node:crypto";
import { Server, isTransactionOrigin } from "@hocuspocus/server";
import { Redis } from "@hocuspocus/extension-redis";
import { Database } from "@hocuspocus/extension-database";
import { resolveBoardAccess } from "@synccanvas/api/board-access";
import { postgres } from "@synccanvas/api/db";
import { verifySession, AUDIENCE, WS_AUDIENCE } from "@synccanvas/api/session";
import { AwarenessStateSchema, BOARD_DOCUMENT_PREFIX, type Role } from "@synccanvas/shared";
import { z } from "zod";
import { closeSnapshotCommands, handleSnapshotRequest, saveAutoSnapshot } from "./snapshots.js";

export interface Context { userId: string; userName: string; userColour: string; boardId: string; role: Role }
const envelope = z.strictObject({ jwt: z.string().optional(), shareToken: z.string().max(256).nullable().optional() });
const boardUuid = z.uuid().refine((value) => value === value.toLowerCase());
function boardId(name: string) {
  // Redis channels and store locks must use the same ID as the database row.
  const id = boardUuid.safeParse(name.slice(BOARD_DOCUMENT_PREFIX.length));
  if (!name.startsWith(BOARD_DOCUMENT_PREFIX) || !id.success) throw new Error("Invalid document");
  return id.data;
}

export function createRealtimeServer() {
  const key = new TextEncoder().encode(process.env.JWT_SECRET ?? "");
  if (key.length < 32) throw new Error("Configure JWT_SECRET before starting realtime");
  const instance = process.env.WS_NAME ?? hostname();
  const autoInterval = z.coerce.number().int().nonnegative().parse(process.env.AUTO_SNAPSHOT_INTERVAL_MS ?? "600000");
  const log = (event: string, fields: object) => console.info(JSON.stringify({ event, instance, ...fields }));
  return new Server<Context>({
    name: instance, port: Number(process.env.WS_PORT ?? 1234), address: "0.0.0.0", quiet: true,
    extensions: [
      new Redis({ host: process.env.REDIS_HOST ?? "127.0.0.1", port: Number(process.env.REDIS_PORT ?? 6379),
        awaitInitialSyncTimeout: 1000, lockTimeout: 1000, disconnectDelay: 1000, storeDelay: 1000 }),
      new Database({
        async fetch({ documentName }) {
          const result = await postgres.query<{state: Buffer}>("SELECT state FROM board_yjs_docs WHERE board_id=$1", [boardId(documentName)]);
          return result.rows[0]?.state ?? null;
        },
        async store({ documentName, state }) {
          await postgres.query(`INSERT INTO board_yjs_docs (board_id,state,updated_at) VALUES ($1,$2,now())
            ON CONFLICT (board_id) DO UPDATE SET state=EXCLUDED.state, updated_at=EXCLUDED.updated_at`,
            [boardId(documentName), state]);
        },
      }),
    ],
    onRequest: (payload) => handleSnapshotRequest(payload, key),
    onDestroy: closeSnapshotCommands,
    async onAuthenticate({ token, documentName, requestHeaders, connectionConfig }) {
      const id = boardId(documentName);
      const bearer = /^Bearer (\S+)$/i.exec(requestHeaders.get("authorization") ?? "")?.[1];
      const input = token || bearer || "";
      let jwt = input;
      let shareToken: string | undefined;
      if (input.startsWith("{")) {
        try {
          const parsed = envelope.parse(JSON.parse(input));
          jwt = parsed.jwt ?? "";
          shareToken = parsed.shareToken ?? undefined;
        } catch { throw new Error("Invalid credentials"); }
      }
      const user = jwt ? await verifySession(postgres, key, jwt, [AUDIENCE, WS_AUDIENCE]) : null;
      if (jwt && !user) throw new Error("Invalid session");
      const access = await resolveBoardAccess(user?.id ?? null, id, shareToken, postgres);
      if (access.status !== "allowed") throw new Error("Board access denied");
      const userId = user?.id ?? randomUUID();
      connectionConfig.readOnly = access.board.role === "viewer";
      return { userId, userName: user?.name ?? "Guest", userColour: user?.colour ?? ("#" + userId.slice(0, 6)),
        boardId: id, role: access.board.role } satisfies Context;
    },
    async beforeHandleAwareness({ context, states, transactionOrigin }) {
      if (!context || !isTransactionOrigin(transactionOrigin) || transactionOrigin.source !== "connection") return;
      for (const [id, state] of states) {
        const parsed = AwarenessStateSchema.safeParse({
          user: { id: context.userId, name: context.userName, colour: context.userColour, role: context.role },
          cursor: state.cursor ?? null, selectedNodeIds: state.selectedNodeIds ?? [], editingNodeId: state.editingNodeId ?? null,
        });
        if (parsed.success) states.set(id, parsed.data);
        else states.delete(id);
      }
    },
    async connected({ context }) { log("connect", { boardId: context.boardId, userId: context.userId, role: context.role }); },
    async onDisconnect({ context }) { log("disconnect", { boardId: context.boardId, userId: context.userId }); },
    async onStoreDocument({ documentName, lastContext, lastTransactionOrigin }) {
      log("store", { boardId: boardId(documentName), userId: lastContext?.userId,
        origin: isTransactionOrigin(lastTransactionOrigin) ? lastTransactionOrigin.source : "unknown" });
    },
    async afterStoreDocument({ documentName }) {
      const id = boardId(documentName);
      try { await saveAutoSnapshot(id, autoInterval); }
      catch { log("auto_snapshot_failed", { boardId: id }); }
    },
  });
}
