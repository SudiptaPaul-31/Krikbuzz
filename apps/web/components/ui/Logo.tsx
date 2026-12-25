// The Krikbuzz mark (DESIGN.md Logo): three stumps that double as a runs-per-over chart, with the
// ball in flight. Drawn from theme tokens, so it is ocean blue with white stumps by day and light
// blue with dark stumps at night. The app icons in public/icons are rendered from
// public/brand/logo.svg, the day version.
export function Logo({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 96 96"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <rect width="96" height="96" rx="24" fill="var(--accent)" />
      <rect x="26" y="40" width="11" height="34" rx="5.5" fill="var(--on-accent)" />
      <rect x="42.5" y="30" width="11" height="44" rx="5.5" fill="var(--on-accent)" />
      <rect x="59" y="48" width="11" height="26" rx="5.5" fill="var(--on-accent)" />
      <circle cx="64.5" cy="31" r="8" fill="var(--brand-ball)" />
    </svg>
  );
}
