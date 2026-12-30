import { useId } from "react";
import { Engraving } from "../../../salikha/Engraving";

export function BillingPermitArtwork() {
  const prefix = useId();

  return (
    <>
      <Engraving className="permit-engraving" />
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
