import { ArrowLeft, Link2, Pencil, Users } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { forgetBoard, offlineBoard, rememberBoard } from "./collab/offlineAccess.js";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import type { Account, Board } from "@synccanvas/shared";
import { ApiError, errorMessage, useResource } from "./api.js";
import { BoardSettings, MembersDialog } from "./BoardDialogs.js";
import { Brand, Notice, RoleBadge } from "./ui.js";

const BoardCanvas = lazy(async () => ({ default: (await import("./canvas/BoardCanvas.js")).BoardCanvas }));

export function BoardPage({ user }: { user: Account | null }) {
  const { id = "" } = useParams();
  const [query] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"settings" | "members" | null>(null);
  const [collaborationHeader, setCollaborationHeader] = useState<HTMLDivElement | null>(null);
  const token = query.get("share");
  const path = `/boards/${encodeURIComponent(id)}${token ? `?shareToken=${encodeURIComponent(token)}` : ""}`;
  const result = useResource<{ board: Board }>(path);
  const onlineBoard = result.data?.board;
  const cached = result.error instanceof TypeError ? offlineBoard(id) : undefined;
  const board = onlineBoard ?? cached?.board;
  const actor = user?.id ?? cached?.actor ?? "guest";
  useEffect(() => {
    if (onlineBoard) rememberBoard(onlineBoard, actor);
    else if (result.error instanceof ApiError) forgetBoard();
  }, [onlineBoard, actor, result.error]);
  useEffect(() => {
    const reload = () => window.location.reload();
    window.addEventListener("online", reload);
    return () => window.removeEventListener("online", reload);
  }, []);
  const signIn = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  const back = board?.access === "member" ? `/?workspace=${board.workspaceId}` : "/";

  return (
    <>
      {!user && <header className="topbar"><Brand />{cached ? "Offline copy" : <Link className="button secondary" to={signIn}>Sign in</Link>}</header>}
      <main className="board-page">
        {user && <Link className="back-link" to={back}><ArrowLeft size={17} aria-hidden="true" /> Workspaces</Link>}
        {result.loading && <p role="status" className="muted">Opening board…</p>}
        {result.error instanceof ApiError && result.error.status === 401 && !user ? (
          <section className="empty-state">
            <h1>Sign in to open this board</h1>
            <p className="muted">Use an account with board access or open a valid share link.</p>
            <Link className="button primary" to={signIn}>Sign in</Link>
          </section>
        ) : <Notice>{result.error && !cached ? errorMessage(result.error) : ""}</Notice>}
        {board && (
          <>
            <header className="page-heading">
              <div className="workspace-title"><h1>{board.title}</h1><RoleBadge role={board.role} /></div>
              <div className="button-group">
                <div className="collaboration-header" ref={setCollaborationHeader}/>
                {!cached && board.role === "owner" && <button type="button" className="button secondary" onClick={() => setDialog("members")}><Users size={17} aria-hidden="true" /> Members</button>}
                {!cached && board.role !== "viewer" && (
                  <button type="button" className="button primary" onClick={() => setDialog("settings")}>
                    {board.access === "member" ? <><Link2 size={17} aria-hidden="true" /> Share & settings</> : <><Pencil size={17} aria-hidden="true" /> Rename board</>}
                  </button>
                )}
              </div>
            </header>
            {!user && board.shareRole === "editor" && <p className="muted guest-note"><Link to={signIn}>Sign in</Link> to use this link’s editing permissions.</p>}
            <Suspense fallback={<p role="status">Loading canvas…</p>}>
              <BoardCanvas key={board.id + actor} boardId={board.id} actor={actor} title={board.title} writable={board.role !== "viewer"}
                member={board.access === "member" && !!user} header={collaborationHeader} share={token} />
            </Suspense>
            {dialog === "members" && <MembersDialog workspaceId={board.workspaceId} close={() => setDialog(null)} />}
            {dialog === "settings" && <BoardSettings board={board} path={path} close={() => setDialog(null)}
              onSaved={(updated) => result.replace({ board: updated })}
              onDeleted={() => navigate(back, { replace: true })} />}
          </>
        )}
      </main>
    </>
  );
}
