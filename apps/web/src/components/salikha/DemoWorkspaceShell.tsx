import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Icon,
  WorkspaceLayout,
  type IconName,
} from "@event-management/ui";

export type DemoNavItem = {
  href: string;
  label: string;
  icon: IconName;
  count?: number;
};

export function DemoWorkspaceShell({
  title,
  nav,
  activeHref,
  homeHref,
  homeLabel,
  organizerNavigation = false,
  headerAction,
  onSignOut,
  children,
}: {
  title: string;
  nav: DemoNavItem[];
  activeHref?: string;
  homeHref: string;
  homeLabel: string;
  organizerNavigation?: boolean;
  headerAction?: ReactNode;
  onSignOut?: () => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    opener.current?.focus();
  };

  useLayoutEffect(() => {
    if (open) closer.current?.focus();
  }, [open]);

  return (
    <div
      className="demo-workspace"
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) close();
      }}
    >
      <WorkspaceLayout
        sidebar={
          <>
            <aside
              className={`sidebar demo-sidebar${open ? " sidebar-open" : ""}`}
            >
              <div className="sidebar-top">
                <a className="demo-wordmark" href="/">
                  SALIKHA
                </a>
                <Button
                  ref={closer}
                  size="icon"
                  variant="plain"
                  icon="close"
                  className="sidebar-close"
                  aria-label="Close navigation"
                  onClick={close}
                />
              </div>
              <div className="workspace-label">{title}</div>
              <nav
                id="demo-workspace-nav"
                className="side-nav"
                aria-label={`${title} navigation`}
              >
                {nav.map(({ href, label, icon, count }) => (
                  <a
                    key={href}
                    href={href}
                    aria-current={activeHref === href ? "page" : undefined}
                  >
                    <Icon name={icon} size={17} />
                    {label}
                    {count !== undefined && <Badge tone="cream">{count}</Badge>}
                  </a>
                ))}
              </nav>
              <div className="sidebar-user">
                <a className="demo-muted" href={homeHref}>
                  {homeLabel}
                </a>
                {onSignOut && (
                  <Button variant="plain" onClick={onSignOut}>
                    Sign out
                  </Button>
                )}
                {organizerNavigation && (
                  <>
                    <a className="demo-muted" href="/app/events">
                      My events
                    </a>
                    <a className="demo-muted" href="/organizers">
                      Browse organizers
                    </a>
                  </>
                )}
              </div>
            </aside>
            {open && (
              <div
                className="sidebar-scrim"
                aria-hidden="true"
                onClick={close}
              />
            )}
          </>
        }
        header={
          <header className="app-header">
            <div className="app-header-leading">
              <Button
                ref={opener}
                variant="plain"
                size="icon"
                icon="menu"
                className="app-menu"
                aria-label="Open navigation"
                aria-expanded={open}
                aria-controls="demo-workspace-nav"
                onClick={() => setOpen(true)}
              />
              <div className="app-header-title">{title}</div>
            </div>
            {headerAction}
            {!onSignOut && <Badge tone="cream">Demo only</Badge>}
          </header>
        }
      >
        <div className="demo-workspace-content content-stack">
          {!onSignOut && (
            <p className="demo-note" role="note">
              Prototype · Changes are stored in this browser.
            </p>
          )}
          {children}
        </div>
      </WorkspaceLayout>
    </div>
  );
}
