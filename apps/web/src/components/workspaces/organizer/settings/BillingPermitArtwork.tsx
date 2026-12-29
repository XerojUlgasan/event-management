import { useId } from "react";

// Three groups of fine curves form the engraved background of the permit.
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

export function BillingPermitArtwork() {
  const prefix = useId();

  return (
    <>
      <svg
        className="permit-engraving"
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
      <svg className="permit-seal" viewBox="-80 -80 160 160" aria-hidden="true">
        <defs>
          <path d="M-43 0A43 43 0 0 1 43 0" id={prefix + "-top"} />
          <path d="M-53 0A53 53 0 0 0 53 0" id={prefix + "-bottom"} />
          <path
            id={prefix + "-spark"}
            d="m0 -10-1.4 3.8a8 8 0 0 1-4.8 4.8L-10 0l3.8 1.4a8 8 0 0 1 4.8 4.8L0 10l1.4-3.8a8 8 0 0 1 4.8-4.8L10 0 6.2-1.4a8 8 0 0 1-4.8-4.8Z"
          />
        </defs>
        <circle r="64" fill="var(--accent)" />
        <g fill="none" stroke="currentColor">
          {Array.from({ length: 48 }, (_, i) => (
            <ellipse
              key={i}
              rx="9.9"
              ry="21.6"
              cy="-53"
              strokeWidth=".82"
              transform={`rotate(${i * 7.5})`}
            />
          ))}
          <circle r="62.4" fill="var(--accent)" strokeWidth="1.1" />
          <circle r="59.5" strokeWidth=".85" />
          <circle r="36" strokeWidth="1.2" />
          <circle r="33" strokeWidth=".8" strokeDasharray="1.3 2.1" />
          <circle
            r="25.75"
            strokeWidth="6.5"
            strokeDasharray="1 4.056"
            opacity=".85"
          />
          <use
            href={"#" + prefix + "-spark"}
            strokeWidth="1.35"
            transform="scale(1.92)"
            strokeLinejoin="round"
          />
        </g>
        <g fill="currentColor" textAnchor="middle">
          <use
            href={"#" + prefix + "-spark"}
            transform="translate(-48 0) scale(.56)"
          />
          <use
            href={"#" + prefix + "-spark"}
            transform="translate(48 0) scale(.56)"
          />
          <text fontSize="15.5" fontWeight="650" letterSpacing="3">
            <textPath href={"#" + prefix + "-top"} startOffset="50%">
              SALIKHA
            </textPath>
          </text>
          <text fontSize="13.5" fontWeight="600" letterSpacing="2.8">
            <textPath href={"#" + prefix + "-bottom"} startOffset="50%">
              ORGANIZER
            </textPath>
          </text>
        </g>
      </svg>
    </>
  );
}
