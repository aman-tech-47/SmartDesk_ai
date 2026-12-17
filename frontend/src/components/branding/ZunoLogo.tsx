interface ZunoLogoProps {
  variant?: "full" | "mark";
  size?: number;
  className?: string;
  alt?: string;
}

/**
 * Official Zuno logo. `full` uses the wordmark crop and `mark` uses the
 * "Z" mark crop. Both are derived from assets/branding/zuno.webp without
 * changing its typography, gradient, or proportions.
 */
export function ZunoLogo({
  variant = "full",
  size,
  className = "",
  alt = "Zuno",
}: ZunoLogoProps) {
  if (variant === "mark") {
    const px = size ?? 32;
    return (
      <img
        src="/branding/zuno-mark.webp"
        alt={alt}
        width={px}
        height={px}
        className={`zuno-logo zuno-logo-mark ${className}`.trim()}
        draggable={false}
      />
    );
  }

  const height = size ?? 28;
  const width = Math.round((height * 720) / 204);
  return (
    <img
      src="/branding/zuno-logo.webp"
      alt={alt}
      width={width}
      height={height}
      className={`zuno-logo zuno-logo-full ${className}`.trim()}
      draggable={false}
    />
  );
}
