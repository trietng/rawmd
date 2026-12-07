import { useId } from "react";

interface AppIconProps {
  size?: number;
  className?: string;
}

export function AppIcon({ size = 20, className }: AppIconProps) {
  const uid = useId();
  const bgId = `${uid}-bg`;
  const borderId = `${uid}-border`;
  const glowId = `${uid}-glow`;
  const caretId = `${uid}-caret`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      width={size}
      height={size}
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={bgId}
          x1="64"
          y1="32"
          x2="448"
          y2="480"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#1b2030" />
          <stop offset="55%" stopColor="#11141c" />
          <stop offset="100%" stopColor="#0b0d13" />
        </linearGradient>
        <linearGradient
          id={borderId}
          x1="48"
          y1="24"
          x2="464"
          y2="488"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
          <stop offset="50%" stopColor="#7aa2ff" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#7aa2ff" stopOpacity="0.32" />
        </linearGradient>
        <radialGradient
          id={glowId}
          cx="352"
          cy="256"
          r="180"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#7aa2ff" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#7aa2ff" stopOpacity="0" />
        </radialGradient>
        <linearGradient
          id={caretId}
          x1="352"
          y1="136"
          x2="352"
          y2="376"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#9cbaff" />
          <stop offset="50%" stopColor="#7aa2ff" />
          <stop offset="100%" stopColor="#5a84f5" />
        </linearGradient>
      </defs>

      <rect x="24" y="24" width="464" height="464" rx="112" fill={`url(#${bgId})`} />
      <rect x="24" y="24" width="464" height="464" rx="112" fill={`url(#${glowId})`} />
      <rect
        x="27"
        y="27"
        width="458"
        height="458"
        rx="109"
        stroke={`url(#${borderId})`}
        strokeWidth="6"
      />

      <path
        d="M134 180 Q134 168 146 168 H176 Q188 168 188 180 V204 C204 178 232 166 266 166 H284 Q296 166 296 178 V208 Q296 220 284 220 H262 C218 220 188 246 188 290 V356 Q188 368 176 368 H146 Q134 368 134 356 Z"
        fill="#e5e9f2"
      />

      <rect x="328" y="136" width="48" height="240" rx="18" fill={`url(#${caretId})`} />
    </svg>
  );
}
