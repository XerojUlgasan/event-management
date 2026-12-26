import type { MouseEventHandler, ReactNode } from "react";

export function ActionLink({
  href,
  children,
  variant = "text",
  className = "",
  onClick,
}: {
  href: string;
  children: ReactNode;
  variant?: "text" | "solid";
  className?: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
}) {
  return (
    <a
      className={`cl-action-link cl-action-link--${variant} ${className}`.trim()}
      href={href}
      onClick={onClick}
    >
      <span>{children}</span>
      <span className="cl-action-link__arrow" aria-hidden="true">
        ↗
      </span>
    </a>
  );
}
