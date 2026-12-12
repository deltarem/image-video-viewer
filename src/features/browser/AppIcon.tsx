// App icon (brand 2).
export function AppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7" fill="#2F6BEA" />
      <rect
        x="7"
        y="9"
        width="18"
        height="14"
        rx="2.5"
        fill="none"
        stroke="#FFFFFF"
        strokeWidth="2"
      />
      <path d="M14 13.2v5.6l4.8-2.8z" fill="#FFFFFF" />
    </svg>
  );
}
