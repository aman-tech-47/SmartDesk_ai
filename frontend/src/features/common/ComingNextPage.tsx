import { Layers } from "lucide-react";
import { Link } from "react-router-dom";
import { EmptyState } from "../../components/ui/EmptyState";

interface ComingNextPageProps {
  title: string;
  description: string;
  phase: string;
}

export function ComingNextPage({
  title,
  description,
  phase,
}: ComingNextPageProps) {
  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{title}</h1>
          <p className="page-description">{description}</p>
        </div>
      </div>
      <EmptyState
        icon={<Layers size={28} color="var(--primary)" />}
        title={`${title} scheduled for ${phase}`}
        description="The navigation route and workspace shell are wired up. This module will be implemented next."
        action={
          <Link to="/app/dashboard" className="btn btn-secondary">
            Back to Dashboard
          </Link>
        }
      />
    </div>
  );
}
