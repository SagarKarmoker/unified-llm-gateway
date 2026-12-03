export function Logo({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <rect width="24" height="24" rx="7" fill="var(--accent)" />
      <circle cx="9.2" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.9" />
      <circle cx="14.8" cy="12" r="3.4" fill="none" stroke="#fff" strokeWidth="1.9" opacity="0.6" />
    </svg>
  );
}
