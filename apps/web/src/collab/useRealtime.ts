import { HocuspocusProvider } from "@hocuspocus/provider";
import { useEffect, useRef, useState } from "react";
import type { Doc } from "yjs";
import { BOARD_DOCUMENT_PREFIX } from "@synccanvas/shared";
import { api } from "../api.js";

function socketUrl() {
  const override = import.meta.env.DEV && new URLSearchParams(location.search).get("ws");
  const url = new URL(import.meta.env.VITE_WS_URL || location.origin);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (!import.meta.env.VITE_WS_URL) url.port = "1234";
  if (override === "1234" || override === "1235") url.port = override;
  return url.href;
}

export function useRealtime(doc: Doc, boardId: string, actor: string, share: string | null) {
  const [provider, setProvider] = useState<HocuspocusProvider>();
  const [status, setStatus] = useState<"offline" | "syncing" | "synced" | "denied">("offline");
  const [readonly, setReadonly] = useState(false);
  const [paused, setPaused] = useState(false);
  const manual = useRef(false);
  useEffect(() => {
    let live = true;
    let denied = false;
    manual.current = false;
    const client = new HocuspocusProvider({
      url: socketUrl(), name: BOARD_DOCUMENT_PREFIX + boardId, document: doc,
      token: async () => {
        const jwt = actor === "guest" ? undefined : (await api<{token: string}>("/auth/realtime-token", { method: "POST" })).token;
        return JSON.stringify({ jwt, shareToken: share });
      },
      onOpen: () => { if (live) setStatus("syncing"); },
      onAuthenticated: ({ scope }) => { denied = false; if (live) setReadonly(scope === "readonly"); },
      onAuthenticationFailed: () => { denied = true; if (live) setStatus("denied"); },
      onSynced: ({ state }) => { if (live && state && !denied) setStatus(client.hasUnsyncedChanges && client.authorizedScope !== "readonly" ? "syncing" : "synced"); },
      onUnsyncedChanges: ({ number }) => {
        if (live && client.synced && !denied && client.authorizedScope !== "readonly") setStatus(number ? "syncing" : "synced");
      },
      onClose: () => { if (live) setStatus(denied ? "denied" : "offline"); },
    });
    const offline = () => { client.disconnect(); setStatus("offline"); };
    const online = () => { if (!manual.current) void client.connect(); };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    if (!navigator.onLine) offline();
    setProvider(client);
    setPaused(false);
    return () => {
      live = false;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      client.destroy();
    };
  }, [doc, boardId, actor, share]);
  function toggle() {
    manual.current = !manual.current;
    setPaused(manual.current);
    if (manual.current) {
      provider?.disconnect();
      setStatus("offline");
    } else if (navigator.onLine) void provider?.connect();
  }
  return { provider, status, readonly, paused, toggle };
}
