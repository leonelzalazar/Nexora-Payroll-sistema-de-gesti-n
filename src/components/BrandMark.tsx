interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 26 }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="28" height="28" rx="6" fill="#0F4C5C" />
      <path
        d="M8.25 19.5V8.5H10.55L17.45 16.5V8.5H19.75V19.5H17.45L10.55 11.5V19.5H8.25Z"
        fill="#FFFFFF"
      />
    </svg>
  );
}
