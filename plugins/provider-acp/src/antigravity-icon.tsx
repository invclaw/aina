import { useId } from "react";

const ANTIGRAVITY_PATH =
  "M14.1452 14.6818C14.9937 15.3182 16.2664 14.894 15.0997 13.7273C11.5998 10.3333 12.3421 1 7.99366 1C3.64518 1 4.3876 10.3333 0.887603 13.7273C-0.385123 15 0.993664 15.3182 1.84215 14.6818C5.13002 12.4545 4.9179 8.5303 7.99366 8.5303C11.0694 8.5303 10.8573 12.4545 14.1452 14.6818Z";

export function AntigravityProviderIcon({ className }: { className?: string }) {
  const idPrefix = useId().replace(/[^A-Za-z0-9_-]/gu, "");
  const greenId = `${idPrefix}-ag-green`;
  const redId = `${idPrefix}-ag-red`;
  const yellowId = `${idPrefix}-ag-yellow`;
  const blueId = `${idPrefix}-ag-blue`;
  return (
    <svg
      className={className}
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      data-antigravity-icon=""
    >
      <g className="bb-provider-multicolor-art">
        <defs>
          <radialGradient id={greenId} cx="30%" cy="38%" r="42%">
            <stop offset="0%" stopColor="#34A853" stopOpacity="1" />
            <stop offset="40%" stopColor="#34A853" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#34A853" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={redId} cx="72%" cy="34%" r="42%">
            <stop offset="0%" stopColor="#EA4335" stopOpacity="1" />
            <stop offset="42%" stopColor="#EA4335" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#EA4335" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={yellowId} cx="50%" cy="10%" r="36%">
            <stop offset="0%" stopColor="#FBBC04" stopOpacity="1" />
            <stop offset="42%" stopColor="#FBBC04" stopOpacity="0.78" />
            <stop offset="100%" stopColor="#FBBC04" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={blueId} cx="50%" cy="60%" r="34%">
            <stop offset="0%" stopColor="#3186FF" stopOpacity="0.92" />
            <stop offset="55%" stopColor="#3186FF" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#3186FF" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path d={ANTIGRAVITY_PATH} fill="#3186FF" />
        <path d={ANTIGRAVITY_PATH} fill={`url(#${greenId})`} />
        <path d={ANTIGRAVITY_PATH} fill={`url(#${redId})`} />
        <path d={ANTIGRAVITY_PATH} fill={`url(#${yellowId})`} />
        <path d={ANTIGRAVITY_PATH} fill={`url(#${blueId})`} />
      </g>
      <path
        className="bb-provider-monochrome-art"
        d={ANTIGRAVITY_PATH}
        fill="currentColor"
      />
    </svg>
  );
}
