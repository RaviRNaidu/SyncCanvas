import { ArrowUpRight, Boxes, LayoutGrid, Plus, Settings2, Users } from "lucide-react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Board, Workspace } from "@synccanvas/shared";
import { api, errorMessage, useResource } from "./api.js";
import { BoardSettings, MembersDialog, NameDialog } from "./BoardDialogs.js";
import { Notice, RoleBadge } from "./ui.js";

export function Dashboard() {
  const [query, setQuery] = useSearchParams();
  const [modal, setModal] = useState<"workspace" | "board" | "members" | null>(null);
  const [settings, setSettings] = useState<Board | null>(null);
  const workspaces = useResource<{ workspaces: Workspace[] }>("/workspaces");
  const list = workspaces.data?.workspaces ?? [];
  const workspace = list.find((entry) => entry.id === query.get("workspace")) ?? list[0];
  const path = workspace ? `/workspaces/${workspace.id}/boards` : null;
  const boardList = useResource<{ boards: Board[] }>(path);
  const boards = boardList.data?.boards ?? [];
  const canCreate = workspace && workspace.role !== "viewer";

  async function createWorkspace(name: string) {
    const { workspace: created } = await api<{ workspace: Workspace }>("/workspaces", { method: "POST", body: { name } });
    workspaces.replace({ workspaces: [...list, created] });
    setQuery({ workspace: created.id });
  }

  async function createBoard(title: string) {
    if (!path) return;
    const { board } = await api<{ board: Board }>(path, { method: "POST", body: { title } });
    boardList.replace({ boards: [board, ...boards] });
  }

  return (
    <div className="dashboard">
      <aside className="sidebar">
        <div className="sidebar-heading">
          <h2>Workspaces</h2>
          <button type="button" className="icon-button" aria-label="New workspace" title="New workspace" onClick={() => setModal("workspace")}>
            <Plus size={19} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Workspaces" className="workspace-list">
          {list.map((entry) => (
            <Link key={entry.id} to={`/?workspace=${entry.id}`} className="workspace-link"
              aria-current={workspace?.id === entry.id ? "page" : undefined}>
              <Boxes size={17} aria-hidden="true" /><span>{entry.name}</span>
            </Link>
          ))}
        </nav>
        <Link to="/status" className="status-link">Service status</Link>
      </aside>
      <main className="dashboard-main">
        <Notice>{workspaces.error ? errorMessage(workspaces.error) : ""}</Notice>
        {workspaces.loading && <p role="status" className="muted">Loading workspaces…</p>}
        {!workspace && !workspaces.loading && !workspaces.error && (
          <section className="empty-state">
            <div className="feature-icon"><Boxes size={26} aria-hidden="true" /></div>
            <h1>Create your first workspace</h1>
            <p className="muted">Workspaces hold boards and their members.</p>
            <button className="button primary" type="button" onClick={() => setModal("workspace")}><Plus size={17} aria-hidden="true" /> Create workspace</button>
          </section>
        )}
        {workspace && (
          <>
            <div className="page-heading">
              <div className="workspace-title"><h1>{workspace.name}</h1><RoleBadge role={workspace.role} /></div>
              <div className="button-group">
                {workspace.role === "owner" && <button className="button secondary" type="button" onClick={() => setModal("members")}><Users size={17} aria-hidden="true" /> Members</button>}
                {canCreate && <button className="button primary" type="button" onClick={() => setModal("board")}><Plus size={18} aria-hidden="true" /> New board</button>}
              </div>
            </div>
            <div className="section-heading"><h2>Boards</h2>{boardList.data && <span className="muted">{boards.length}</span>}</div>
            <Notice>{boardList.error ? errorMessage(boardList.error) : ""}</Notice>
            {boardList.loading && <p role="status" className="muted">Loading boards…</p>}
            {boardList.data && boards.length === 0 && (
              <section className="empty-state board-empty">
                <div className="feature-icon"><LayoutGrid size={24} aria-hidden="true" /></div>
                <h3>No boards yet</h3>
                {canCreate && <p className="muted">Use New board to create one in this workspace.</p>}
              </section>
            )}
            <ul className="board-grid">
              {boards.map((board) => (
                <li className="board-card" key={board.id}>
                  <Link className="board-preview blueprint" to={`/boards/${board.id}`} tabIndex={-1} aria-hidden="true">
                    <div className="board-preview-icon"><LayoutGrid size={25} /></div>
                  </Link>
                  <div className="board-card-info">
                    <Link className="board-card-title" to={`/boards/${board.id}`}>{board.title}<ArrowUpRight size={15} aria-hidden="true" /></Link>
                    {board.role !== "viewer" && <button type="button" className="icon-button" aria-label={`Settings for ${board.title}`} onClick={() => setSettings(board)}><Settings2 size={17} aria-hidden="true" /></button>}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </main>
      {modal === "workspace" && <NameDialog title="New workspace" label="Workspace name" limit={100} action="Create workspace" save={createWorkspace} close={() => setModal(null)} />}
      {modal === "board" && <NameDialog title="New board" label="Board title" limit={120} action="Create board" save={createBoard} close={() => setModal(null)} />}
      {modal === "members" && workspace && <MembersDialog workspaceId={workspace.id} close={() => setModal(null)} />}
      {settings && <BoardSettings board={settings} path={`/boards/${settings.id}`} close={() => setSettings(null)}
        onSaved={(board) => boardList.replace({ boards: boards.map((entry) => entry.id === board.id ? board : entry) })}
        onDeleted={() => { boardList.replace({ boards: boards.filter(({ id }) => id !== settings.id) }); setSettings(null); }} />}
    </div>
  );
}
