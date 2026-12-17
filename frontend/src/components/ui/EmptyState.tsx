import type { ReactNode } from "react";
import { ZunoLogo } from "../branding/ZunoLogo";

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <div className="empty-state">
      {icon ? (
        <div aria-hidden="true">{icon}</div>
      ) : (
        <div className="empty-brand-mark" aria-hidden="true">
          <ZunoLogo variant="mark" size={32} alt="" />
        </div>
      )}
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
