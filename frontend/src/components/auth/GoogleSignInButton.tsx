import { useEffect, useRef, useState } from "react";
import { useTheme } from "../../app/ThemeContext";

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GoogleIdConfiguration {
  client_id: string;
  callback: (response: GoogleCredentialResponse) => void;
  auto_select?: boolean;
  cancel_on_tap_outside?: boolean;
  ux_mode?: "popup" | "redirect";
}

interface GoogleButtonOptions {
  type?: "standard" | "icon";
  theme?: "outline" | "filled_blue" | "filled_black";
  size?: "large" | "medium" | "small";
  text?: "signin_with" | "signup_with" | "continue_with" | "signin";
  shape?: "rectangular" | "pill" | "circle" | "square";
  logo_alignment?: "left" | "center";
  width?: number;
}

interface GoogleAccountsId {
  initialize: (config: GoogleIdConfiguration) => void;
  renderButton: (parent: HTMLElement, options: GoogleButtonOptions) => void;
}

interface GoogleAccounts {
  accounts: {
    id: GoogleAccountsId;
  };
}

declare global {
  interface Window {
    google?: GoogleAccounts;
  }
}

const GIS_SCRIPT_ID = "google-identity-services";
const GIS_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
let scriptPromise: Promise<void> | null = null;

export function getGoogleClientId(): string {
  return (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? "").trim();
}

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (scriptPromise) {
    return scriptPromise;
  }

  scriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(
      GIS_SCRIPT_ID
    ) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");

    const handleLoad = () => {
      if (window.google?.accounts?.id) {
        resolve();
      } else {
        reject(new Error("Google Identity Services did not initialize."));
      }
    };
    const handleError = () => {
      script.remove();
      reject(new Error("Google Identity Services failed to load."));
    };

    script.addEventListener("load", handleLoad, { once: true });
    script.addEventListener("error", handleError, { once: true });

    if (!existing) {
      script.id = GIS_SCRIPT_ID;
      script.src = GIS_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
  }).catch((error) => {
    scriptPromise = null;
    throw error;
  });

  return scriptPromise;
}

type ScriptStatus = "idle" | "loading" | "ready" | "error";

export interface GoogleSignInButtonProps {
  onCredential: (credential: string) => void | Promise<void>;
  onCancel?: () => void;
  loading?: boolean;
  disabled?: boolean;
  text?: GoogleButtonOptions["text"];
}

function getButtonLabel(text: GoogleButtonOptions["text"]): string {
  if (text === "signin_with") return "Sign in with Google";
  if (text === "signup_with") return "Sign up with Google";
  if (text === "signin") return "Sign in with Google";
  return "Continue with Google";
}

function GoogleGLogo() {
  return (
    <svg viewBox="0 0 48 48" width="16" height="16" aria-hidden="true">
      <path
        fill="#FFC107"
        d="M43.611,20.083H42V20H24v8h11.303c-1.649,4.657-6.08,8-11.303,8-6.627,0-12-5.373-12-12s5.373-12,12-12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4 12.955,4,4,12.955,4,24s8.955,20,20,20s20-8.955,20-20C44,22.659,43.862,21.35,43.611,20.083z"
      />
      <path
        fill="#FF3D00"
        d="M6.306,14.691l6.571,4.819C14.655,15.108,18.961,12,24,12c3.059,0,5.842,1.154,7.961,3.039l5.657-5.657C34.046,6.053,29.268,4,24,4C16.318,4,9.656,8.337,6.306,14.691z"
      />
      <path
        fill="#4CAF50"
        d="M24,44c5.166,0,9.86-1.977,13.409-5.192l-6.19-5.238C29.211,35.091,26.715,36,24,36c-5.202,0-9.619-3.317-11.283-7.946l-6.522,5.025C9.505,39.556,16.227,44,24,44z"
      />
      <path
        fill="#1976D2"
        d="M43.611,20.083H42V20H24v8h11.303c-0.792,2.237-2.231,4.166-4.087,5.571c0.001-0.001,0.002-0.001,0.003-0.002l6.19,5.238C36.971,39.205,44,34,44,24C44,22.659,43.862,21.35,43.611,20.083z"
      />
    </svg>
  );
}

export function GoogleSignInButton({
  onCredential,
  onCancel,
  loading = false,
  disabled = false,
  text = "continue_with",
}: GoogleSignInButtonProps) {
  const clientId = getGoogleClientId();
  const { theme } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<ScriptStatus>(() =>
    window.google?.accounts?.id ? "ready" : "idle"
  );
  const handlersRef = useRef({ onCredential, onCancel });
  handlersRef.current = { onCredential, onCancel };
  const busyRef = useRef(loading || disabled);
  busyRef.current = loading || disabled;

  useEffect(() => {
    if (!clientId) return;
    if (window.google?.accounts?.id) {
      setStatus("ready");
      return;
    }
    let active = true;
    setStatus("loading");
    void loadGoogleScript()
      .then(() => {
        if (active) setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [clientId]);

  useEffect(() => {
    if (!clientId || status !== "ready") return;
    const googleId = window.google?.accounts?.id;
    const container = containerRef.current;
    if (!googleId || !container) return;

    let cancelled = false;
    const render = () => {
      if (cancelled) return;
      const containerWidth = container.clientWidth || 320;
      const width = Math.min(400, Math.max(200, Math.floor(containerWidth)));
      const resolvedTheme = theme === "dark" ? "filled_black" : "outline";

      try {
        googleId.initialize({
          client_id: clientId,
          callback: (response: GoogleCredentialResponse) => {
            if (busyRef.current) return;
            if (!response?.credential) {
              handlersRef.current.onCancel?.();
              return;
            }
            void handlersRef.current.onCredential(response.credential);
          },
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: "popup",
        });
        container.replaceChildren();
        googleId.renderButton(container, {
          type: "standard",
          theme: resolvedTheme,
          size: "large",
          text,
          shape: "rectangular",
          logo_alignment: "left",
          width,
        });
      } catch {
        setStatus("error");
      }
    };

    render();

    let observer: ResizeObserver | null = null;
    let lastWidth = container.clientWidth;
    const handleResize = () => {
      const nextWidth = container.clientWidth;
      if (Math.abs(nextWidth - lastWidth) >= 24) {
        lastWidth = nextWidth;
        render();
      }
    };
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(handleResize);
      observer.observe(container);
    } else {
      window.addEventListener("resize", handleResize);
    }

    return () => {
      cancelled = true;
      observer?.disconnect();
      if (!observer) {
        window.removeEventListener("resize", handleResize);
      }
    };
  }, [clientId, status, text, theme]);

  if (!clientId) return null;

  return (
    <div className="google-signin" aria-busy={loading || status === "loading"}>
      {status === "error" ? (
        <div className="alert alert-error" role="alert">
          <span>
            Google Sign-In is unavailable right now. Please use email and
            password or try again later.
          </span>
        </div>
      ) : (
        <>
          <div className="google-signin-button-wrap">
            <div
              ref={containerRef}
              className={`google-signin-button ${
                loading || disabled ? "is-busy" : ""
              }`}
              role="group"
              aria-label={getButtonLabel(text)}
              aria-disabled={loading || disabled}
            />
            {status === "ready" && (
              <div className="google-signin-visual" aria-hidden="true">
                <span className="google-signin-logo">
                  <GoogleGLogo />
                </span>
                <span>{getButtonLabel(text)}</span>
              </div>
            )}
          </div>
          {status !== "ready" && (
            <div className="google-signin-loading" role="status">
              Loading Google Sign-In...
            </div>
          )}
          {loading && (
            <div className="google-signin-status" role="status">
              Signing you in with Google...
            </div>
          )}
        </>
      )}
    </div>
  );
}
