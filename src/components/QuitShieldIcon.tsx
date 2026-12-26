export function QuitShieldIcon({
  className = 'w-4 h-4',
  filled = false,
}: {
  className?: string;
  filled?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M12 2.75L4.75 5.65V11.35C4.75 16.05 7.82 20.12 12 21.5C16.18 20.12 19.25 16.05 19.25 11.35V5.65L12 2.75Z"
        fill={filled ? 'currentColor' : 'none'}
        fillOpacity={filled ? 0.18 : 0}
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.15 12.15L11.15 14.15L15.15 9.85"
        stroke="currentColor"
        strokeWidth={2.15}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
