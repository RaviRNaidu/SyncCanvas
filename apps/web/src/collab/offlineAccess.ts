import type { Board } from "@synccanvas/shared";

// A previously authorized history entry can reopen its local copy in this tab.
// Never cache API responses or reusable session/share credentials in the app shell.
const epochKey = "synccanvas:account-epoch";
const tabKey = "synccanvas:offline-tab";
export function invalidateOfflineAccess() {
  localStorage.setItem(epochKey, crypto.randomUUID());
}
export function rememberBoard(board: Board, actor: string) {
  const tab = sessionStorage.getItem(tabKey) ?? crypto.randomUUID();
  sessionStorage.setItem(tabKey, tab);
  const grant = { board: { ...board, shareToken: null }, actor, epoch: localStorage.getItem(epochKey),
    tab };
  history.replaceState({ ...history.state, localCanvas: grant }, "");
}
export function forgetBoard() {
  history.replaceState({ ...history.state, localCanvas: undefined }, "");
}
export function offlineBoard(id: string): { board: Board; actor: string } | undefined {
  const grant = history.state?.localCanvas;
  if (!navigator.onLine && grant?.board.id === id && grant.tab && grant.tab === sessionStorage.getItem(tabKey)
    && grant.epoch === localStorage.getItem(epochKey)) return grant;
}
