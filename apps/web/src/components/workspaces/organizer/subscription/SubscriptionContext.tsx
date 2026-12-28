import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  can,
  type SubscriptionStatus,
} from "@event-management/contracts/subscription-status";
import { ActionLink, Button, Panel } from "@event-management/ui";
import {
  getMe,
  type OrganizerMembership,
} from "../../../../lib/data/auth/session";
import { organizerWorkspaceHref } from "../../../../lib/navigation/salikha-routes";

type SubscriptionContextValue = {
  status: SubscriptionStatus | null;
  expiresAt: string | null;
  graceEndsAt: string | null;
  canManage: boolean;
  canMessage: boolean;
  canRenew: boolean;
  /** The status has never loaded. */
  failed: boolean;
  refresh: () => Promise<void>;
};

const Context = createContext<SubscriptionContextValue | null>(null);

const SetupContext = createContext(false);

/** For controls that also render outside the workspace (platform admin). */
export function useOptionalSubscription() {
  return useContext(Context);
}

export function useSubscription() {
  const value = useContext(Context);

  if (!value) throw new Error("SubscriptionProvider is missing");

  return value;
}

export function SubscriptionProvider({
  organizerId,
  initial,
  children,
}: {
  organizerId: string;
  initial?: OrganizerMembership;
  children: ReactNode;
}) {
  const [membership, setMembership] = useState<OrganizerMembership | undefined>(
    initial,
  );
  const sequence = useRef(0);
  const [retry, setRetry] = useState(0);
  const [errored, setErrored] = useState(false);

  const load = useCallback(
    async (denied = false) => {
      const request = ++sequence.current;

      try {
        const profile = await getMe();

        if (request !== sequence.current) return;

        setErrored(false);

        setMembership(
          [
            ...profile.organizerMemberships,
            ...profile.organizerInquiryMemberships,
          ].find((item) => item.id === organizerId),
        );
      } catch {
        if (request === sequence.current) {
          setErrored(true);

          // A refused write proves the last status is stale. Otherwise keep it.
          if (denied) setMembership(undefined);
        }
      } finally {
        if (request === sequence.current) setRetry((value) => value + 1);
      }
    },
    [organizerId],
  );

  const refresh = useCallback(() => load(), [load]);

  useEffect(() => {
    if (!initial) void refresh();

    const onDenied = () => void load(true);

    const onVisible = () => {
      if (!document.hidden) void refresh();
    };

    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("clemora:subscription-inactive", onDenied);

    return () => {
      sequence.current++;
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("clemora:subscription-inactive", onDenied);
    };
  }, [initial, load, refresh]);
  const expiresAt =
    membership && "expiresAt" in membership ? membership.expiresAt : null;
  const graceEndsAt =
    membership && "graceEndsAt" in membership ? membership.graceEndsAt : null;
  useEffect(() => {
    const boundary =
      membership?.status === "active"
        ? expiresAt
        : membership?.status === "grace"
          ? graceEndsAt
          : null;

    if (!boundary) return;

    const delay = Date.parse(boundary) - Date.now();

    if (!Number.isFinite(delay)) return;

    const timer = window.setTimeout(
      () => void refresh(),
      delay <= 0 ? 30000 : Math.min(delay + 100, 2147483647),
    );

    return () => window.clearTimeout(timer);
  }, [membership, expiresAt, graceEndsAt, refresh, retry]);

  const value = useMemo(() => {
    const status = membership?.status ?? null;

    return {
      status,
      expiresAt,
      graceEndsAt,
      canManage: status !== null && can(status, "manage"),
      canMessage: status !== null && can(status, "message"),
      canRenew:
        status !== null &&
        membership?.role !== "customer" &&
        can(status, "renew"),
      failed: errored && !membership,
      refresh,
    };
  }, [membership, expiresAt, graceEndsAt, errored, refresh]);

  return (
    <Context.Provider value={value}>
      <SetupContext.Provider value={membership?.setupRequired ?? false}>
        {children}
      </SetupContext.Provider>
    </Context.Provider>
  );
}

export function SubscriptionNotice({ organizerId }: { organizerId: string }) {
  const { status, graceEndsAt, canRenew, failed, refresh } = useSubscription();
  const setupRequired = useContext(SetupContext);

  if (failed)
    return (
      <Panel role="alert">
        <p>Unable to check your subscription.</p>
        <Button variant="secondary" onClick={() => void refresh()}>
          Retry
        </Button>
      </Panel>
    );

  if (!status || status === "active" || setupRequired) return null;

  return (
    <Panel role="status">
      <p>
        {status === "none"
          ? "Subscribe to open your storefront and manage bookings."
          : status === "grace"
            ? `Your subscription ended. You can still send messages${graceEndsAt ? ` until ${new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" }).format(new Date(graceEndsAt))}` : " during the grace period"}. Renew to manage bookings and reopen your storefront.`
            : "Your subscription ended. Renew to reply to customers, manage bookings and reopen your storefront."}{" "}
        {!canRenew && "Ask an owner or admin to renew."}
      </p>
      {canRenew && (
        <ActionLink href={`${organizerWorkspaceHref(organizerId)}/billing`}>
          {status === "none" ? "Subscribe" : "Renew"}
        </ActionLink>
      )}
    </Panel>
  );
}
