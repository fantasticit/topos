/** 戴眼镜的人物头像，用于专家与扩展能力入口。 */
export function ExpertIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 7.5C4 7.5 3 5.5 3 3.5h10A7.5 7.5 0 0 1 20.5 11v3A7.5 7.5 0 0 1 13 21.5c-2.7 0-4.7-1.3-6-3.5" />
      <path d="M7 7.5h3M6 16v3M9 12.5h2M3 12.5H1.5" />
      <circle cx="6" cy="12.5" r="3" />
      <circle cx="14" cy="12.5" r="3" />
    </svg>
  );
}
