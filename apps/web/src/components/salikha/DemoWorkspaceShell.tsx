import {
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Badge,
  Button,
  Icon,
  WorkspaceLayout,
  type IconName,
} from "@event-management/ui";
import { OrganizerBrand } from "./OrganizerBrand";

export type DemoNavItem = {
  href: string;
  label: string;
  icon: IconName;
  count?: number;
  separated?: boolean;
};

export function DemoWorkspaceShell({
  title,
  nav,
  activeHref,
  homeHref,
  homeLabel,
  organizerNavigation = false,
  organizer,
  headerAction,
  onSignOut,
  signOutError,
  children,
}: {
  title: string;
  nav: DemoNavItem[];
  activeHref?: string;
  homeHref: string;
  homeLabel: string;
  organizerNavigation?: boolean;
  organizer?: {
    slug: string;
    heading?: string;
    homeIcon: IconName;
  };
  headerAction?: ReactNode;
  onSignOut?: () => void;
  signOutError?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const closer = useRef<HTMLButtonElement>(null);

  const drawerOpen = open && !!organizer;

  const close = () => setOpen(false);

  useLayoutEffect(() => {
    if (!open) return;

    closer.current?.focus();
    const desktop = window.matchMedia("(width > 1100px)");
    desktop.addEventListener("change", close);

    return () => {
      desktop.removeEventListener("change", close);
      opener.current?.focus();
    };
  }, [open]);

  return (
    <div
      className={
        organizer ? "demo-workspace organizer-workspace" : "demo-workspace"
      }
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) close();
      }}
    >
      {organizer && !open && (
        <a className="organizer-skip" href="#organizer-content">
          Skip to content
        </a>
      )}
      <WorkspaceLayout
        sidebar={
          <>
            <aside
              className={`sidebar demo-sidebar${open ? " sidebar-open" : ""}`}
            >
              <div className="sidebar-top">
                <a
                  className={organizer ? "organizer-brand" : "demo-wordmark"}
                  href="/"
                  translate="no"
                >
                  {organizer ? (
                    <OrganizerBrand slug={organizer.slug} name={title} />
                  ) : (
                    "SALIKHA"
                  )}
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
              {!organizer && <div className="workspace-label">{title}</div>}
              <nav
                id="demo-workspace-nav"
                className="side-nav"
                aria-label={
                  organizer ? "Organizer navigation" : `${title} navigation`
                }
              >
                {nav.map(({ href, label, icon, count, separated }) => (
                  <Fragment key={href}>
                    {separated && <hr />}
                    <a
                      href={href}
                      aria-current={activeHref === href ? "page" : undefined}
                    >
                      <Icon
                        name={icon}
                        size={organizer ? 19 : 17}
                        fill={
                          organizer && icon === "grid" && activeHref === href
                            ? "currentColor"
                            : "none"
                        }
                      />
                      {label}
                      {count !== undefined && (
                        <Badge
                          tone="cream"
                          variant={organizer ? "counter" : "pill"}
                        >
                          {count}
                        </Badge>
                      )}
                    </a>
                  </Fragment>
                ))}
              </nav>
              <div className="sidebar-user">
                <a
                  className={organizer ? "organizer-store" : "demo-muted"}
                  href={homeHref}
                >
                  {organizer && <Icon name={organizer.homeIcon} size={19} />}
                  {homeLabel}
                  {organizer && <Icon name="arrowUpRight" size={18} />}
                </a>
                {organizer && signOutError && (
                  <p role="alert">{signOutError}</p>
                )}
                {onSignOut && (
                  <Button variant="plain" onClick={onSignOut}>
                    {organizer && <Icon name="signOut" size={19} />}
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
          <header className="app-header" inert={drawerOpen}>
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
              {organizer ? (
                organizer.heading && <h1>{organizer.heading}</h1>
              ) : (
                <div className="app-header-title">{title}</div>
              )}
            </div>
            {headerAction}
            {!onSignOut && <Badge tone="cream">Demo only</Badge>}
          </header>
        }
      >
        <div
          className="demo-workspace-content content-stack"
          id={organizer ? "organizer-content" : undefined}
          tabIndex={organizer ? -1 : undefined}
          inert={drawerOpen}
        >
          {!organizer && signOutError && <p role="alert">{signOutError}</p>}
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
