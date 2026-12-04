import { X } from "lucide-react";
import type { ReactNode } from "react";

interface ModalProps {
  title: string;
  isOpen: boolean;
  isDirty?: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function Modal({
  title,
  isOpen,
  isDirty = false,
  onClose,
  children,
}: ModalProps) {
  if (!isOpen) return null;

  const handleClose = () => {
    if (isDirty && !window.confirm("Discard unsaved changes?")) {
      return;
    }
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="modal-card">
        <div className="modal-header">
          <h2>{title}</h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={handleClose}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
