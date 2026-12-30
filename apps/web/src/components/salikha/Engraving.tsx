import { useId } from "react";

// Three groups of fine curves form the engraved background for billing and booking receipts.
function lines(count: number, curve: (index: number) => string) {
  return Array.from({ length: count }, (_, i) => curve(i)).join(" ");
}

const engraving = [
  lines(
    40,
    (i) =>
      `M86 ${152 + i * 2} C275 ${172 - i * 1.6} 288 ${62 + i * 4} 449 ${78 + i * 2.7} S601 ${-43 + i * 3.6} 744 ${-16 + i * 3.7}`,
  ),
  lines(
    31,
    (i) =>
      `M199 ${179 + i * 3} C${335 + i * 2} ${100 - i * 5} ${440 + i} ${168 - i * 4.8} 519 ${74 - i * 3.9} S630 ${35 + i * 3} 742 ${52 + i * 4.7}`,
  ),
  lines(
    17,
    (i) =>
      `M275 ${-66 + i * 4} C458 ${-69 + i * 3} 391 ${60 + i * 4} 563 ${47 + i * 2.9} S718 ${35 + i * 1.9} 762 ${-66 + i * 3.1}`,
  ),
];

export function Engraving({ className }: { className: string }) {
  const prefix = useId();

  return (
    <svg
      className={className}
      preserveAspectRatio="none"
      viewBox="0 0 700 144"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={prefix + "-ink"}>
          <stop stopColor="var(--pine-300)" stopOpacity="0" />
          <stop offset=".38" stopColor="var(--pine-300)" stopOpacity=".33" />
          <stop offset="1" stopColor="var(--pine-200)" stopOpacity=".52" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${prefix}-ink)`} strokeWidth=".65">
        {engraving.map((d, index) => (
          <path key={index} d={d} />
        ))}
      </g>
    </svg>
  );
}
