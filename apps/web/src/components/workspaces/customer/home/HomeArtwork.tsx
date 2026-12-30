export function Sprig() {
  return (
    <svg
      className="home-sprig"
      viewBox="0 0 72 51"
      fill="none"
      aria-hidden="true"
    >
      <g
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 43C22 34 33 23 55 12M14 37C22 28 18 23 27 11M25 30Q34 28 43 33M37 22Q41 18 40 10" />
        <path
          fill="var(--pine-300)"
          d="M19 29Q16 16 30 6Q29 21 19 29ZM32 28Q47 25 55 36Q39 36 32 28ZM40 18Q35 8 43 2Q45 9 40 18ZM47 16Q54 5 68 8Q62 16 47 16Z"
        />
        <path d="M22 34Q30 40 38 38M35 17L37 24M49 16L57 21" />
      </g>
      <g fill="var(--amber-600)">
        <circle cx="40" cy="38" r="2.5" />
        <circle cx="35" cy="16" r="2.3" />
        <circle cx="59" cy="22" r="2.7" />
      </g>
    </svg>
  );
}

export function Rings() {
  return (
    <svg
      className="home-rings"
      viewBox="0 0 84 63"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <g transform="rotate(-16 30 36)">
        <circle cx="28" cy="37" r="17" />
        <path d="M28 20l-8-8 4-5h9l4 5-9 8m-8-8h17m-9 8-3-8 3-5 4 5-4 8" />
      </g>
      <path d="M40 40a17 17 0 1 0 -1-10M63 5q.5 9 8 9-8 1-8 9-1-8-8-9 7-1 8-9Z" />
      <path d="M77 21v7m-3.5-3.5h7M4 18h7M7.5 15v6" />
    </svg>
  );
}
