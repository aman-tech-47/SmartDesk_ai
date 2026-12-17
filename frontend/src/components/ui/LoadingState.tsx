import { ZunoLogo } from "../branding/ZunoLogo";

export function LoadingState({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="loading-state" role="status" aria-live="polite">
      <div className="loading-brand" aria-hidden="true">
        <ZunoLogo variant="mark" size={30} alt="" />
      </div>
      <div className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
