import { Layers3, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Role } from "@synccanvas/shared";

export function Brand() {
  return (
    <Link to="/" className="brand">
      <span className="brand-mark"><Layers3 size={19} aria-hidden="true" /></span>
      SyncCanvas
    </Link>
  );
}

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`role role-${role}`}>{role}</span>;
}

export function Notice({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="notice">{children}</p> : null;
}

export function Modal({ title, close, children, className = "" }: { title: string; close: () => void; children: ReactNode; className?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={titleId} className={"modal " + className}
      onCancel={(event) => { event.preventDefault(); close(); }}>
      <header className="modal-heading">
        <h2 id={titleId}>{title}</h2>
        <button className="icon-button" type="button" aria-label="Close dialog" onClick={close}>
          <X size={19} aria-hidden="true" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
