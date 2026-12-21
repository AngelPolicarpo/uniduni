/** Balão de conversa com um U. A marca acompanha o destaque da conta. */
export function UniduniMark({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path fill="var(--color-accent-default)" d="M2 14C2 6 7 2 16 2s14 4 14 12v2c0 8-5 12-14 12h-3l-6 3c-1 .5-2 0-2-1v-6c-2-2-3-5-3-8Z" />
      <path d="M10 11v4a6 6 0 0 0 12 0v-4" stroke="var(--color-text-on-accent)" strokeWidth="3.5" strokeLinecap="round" fill="none" />
    </svg>
  );
}
