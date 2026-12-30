import { Copy, Link2, Trash2, UserPlus } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import {
  CollaboratorRoleSchema, InviteMemberInputSchema, UpdateBoardInputSchema,
} from "@synccanvas/shared";
import type { Board, CollaboratorRole, UpdateBoardInput, WorkspaceMember } from "@synccanvas/shared";
import { api, errorMessage, useResource } from "./api.js";
import { Modal, Notice, RoleBadge } from "./ui.js";

export function NameDialog({ title, label, action, limit, save, close }: {
  title: string; label: string; action: string; limit: number; save: (value: string) => Promise<void>; close: () => void;
}) {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (!value) return setError(`Enter a ${label.toLowerCase()}.`);
    setPending(true);
    setError("");
    try {
      await save(value);
      close();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal title={title} close={close}>
      <form className="stack" onSubmit={submit}>
        <label className="field">{label}<input name="name" maxLength={limit} autoFocus required /></label>
        <Notice>{error}</Notice>
        <div className="dialog-actions">
          <button type="button" className="button secondary" onClick={close}>Cancel</button>
          <button className="button primary" disabled={pending}>{pending ? "Saving…" : action}</button>
        </div>
      </form>
    </Modal>
  );
}

export function BoardSettings({ board, path, close, onSaved, onDeleted }: {
  board: Board; path: string; close: () => void; onSaved: (board: Board) => void; onDeleted: () => void;
}) {
  const [current, setCurrent] = useState(board);
  const [title, setTitle] = useState(board.title);
  const [selectedRole, setSelectedRole] = useState<CollaboratorRole | "disabled">(board.shareRole ?? "disabled");
  const [pending, setPending] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const link = current.shareToken
    ? new URL(`/boards/${current.id}?share=${encodeURIComponent(current.shareToken)}`, window.location.origin).href : "";

  async function save(event: FormEvent, input: UpdateBoardInput) {
    event.preventDefault();
    setError("");
    setFeedback("");
    const parsed = UpdateBoardInputSchema.safeParse(input);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check your changes.");
      return;
    }
    setPending(true);
    try {
      const { board: updated } = await api<{ board: Board }>(path, { method: "PATCH", body: parsed.data });
      setCurrent(updated);
      if (input.title !== undefined) setTitle(updated.title);
      if (input.shareRole !== undefined) setSelectedRole(updated.shareRole ?? "disabled");
      onSaved(updated);
      setFeedback(input.title !== undefined ? "Board renamed." : "Share settings saved.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  async function remove() {
    setPending(true);
    setError("");
    try {
      await api<void>(path, { method: "DELETE" });
      onDeleted();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setFeedback("Link copied.");
    } catch {
      setFeedback("Select the link field to copy it.");
    }
  }

  return (
    <Modal title="Board settings" close={close}>
      <div className="stack">
        <form className="stack compact" onSubmit={(event) => save(event, { title })}>
          <label className="field">Board title<input required value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} /></label>
          <button className="button secondary align-start" disabled={pending || current.title === title.trim()}>Rename board</button>
        </form>
        {current.access === "member" && (
          <section className="separated stack compact">
            <h3 className="section-label"><Link2 size={17} aria-hidden="true" /> Share link</h3>
            <form className="inline-form" onSubmit={(event) => save(event, { shareRole: selectedRole === "disabled" ? null : selectedRole })}>
              <label className="field grow">Link role
                <select value={selectedRole} onChange={(event) => setSelectedRole(event.target.value as CollaboratorRole | "disabled")}>
                  <option value="disabled">Disabled</option><option value="viewer">Viewer</option><option value="editor">Editor</option>
                </select>
              </label>
              <button className="button primary" disabled={pending || selectedRole === (current.shareRole ?? "disabled")}>Save sharing</button>
            </form>
            {link && (
              <div className="inline-form">
                <label className="field grow">Invite URL<input readOnly value={link} onFocus={(event) => event.target.select()} /></label>
                <button type="button" className="button secondary" onClick={copyLink}><Copy size={15} aria-hidden="true" /> Copy link</button>
              </div>
            )}
          </section>
        )}
        <Notice>{error}</Notice>
        {feedback && <p role="status" className="feedback">{feedback}</p>}
        {current.role === "owner" && (
          <div className="separated stack compact">
            {confirmDelete ? (
              <>
                <p>Delete “{current.title}” and its board data?</p>
                <div className="dialog-actions">
                  <button type="button" className="button secondary" onClick={() => setConfirmDelete(false)} disabled={pending}>Cancel</button>
                  <button type="button" className="button danger" onClick={remove} disabled={pending}>Confirm delete</button>
                </div>
              </>
            ) : (
              <button type="button" className="button danger align-start" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={16} aria-hidden="true" /> Delete board
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

export function MembersDialog({ workspaceId, close }: { workspaceId: string; close: () => void }) {
  const path = `/workspaces/${workspaceId}/members`;
  const members = useResource<{ members: WorkspaceMember[] }>(path);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [email, setEmail] = useState("");

  async function change(action: () => Promise<unknown>) {
    setError("");
    setPending(true);
    try {
      await action();
      members.reload();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const data = InviteMemberInputSchema.safeParse({ email, role: form.get("role") });
    if (!data.success) {
      setError(data.error.issues[0]?.message ?? "Check the invite fields.");
      return;
    }
    await change(async () => {
      await api(path, { method: "POST", body: data.data });
      setEmail("");
    });
  }

  return (
    <Modal title="Workspace members" close={close}>
      <div className="stack">
        <form className="inline-form" onSubmit={invite}>
          <label className="field grow">Account email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" required />
          </label>
          <label className="field">Role
            <select name="role"><option value="viewer">Viewer</option><option value="editor">Editor</option></select>
          </label>
          <button className="button primary" disabled={pending}><UserPlus size={16} aria-hidden="true" /> Invite</button>
        </form>
        <Notice>{error || (members.error ? errorMessage(members.error) : "")}</Notice>
        {members.loading && <p role="status" className="muted">Loading members…</p>}
        <ul className="member-list">
          {members.data?.members.map((member) => (
            <li className="member-row" key={member.id}>
              <div className="member-identity"><strong>{member.name}</strong><span className="muted">{member.email}</span></div>
              {member.role === "owner" ? <RoleBadge role={member.role} /> : (
                <div className="member-actions">
                  <select aria-label={`Role for ${member.name}`} disabled={pending} value={member.role}
                    onChange={(event) => {
                      const role = CollaboratorRoleSchema.parse(event.target.value);
                      void change(() => api(`${path}/${member.id}`, { method: "PATCH", body: { role } }));
                    }}>
                    <option value="viewer">Viewer</option><option value="editor">Editor</option>
                  </select>
                  <button type="button" className="icon-button" disabled={pending} aria-label={`Remove ${member.name}`}
                    onClick={() => change(() => api(`${path}/${member.id}`, { method: "DELETE" }))}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
