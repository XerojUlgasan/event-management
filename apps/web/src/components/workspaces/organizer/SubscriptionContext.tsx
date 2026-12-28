import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  can,
  type SubscriptionStatus,
} from "@event-management/contracts/subscription-status";
import { ActionLink, Panel } from "@event-management/ui";
import {
  getMe,
  type OrganizerMembership,
} from "../../../lib/data/auth/session";
import { organizerWorkspaceHref } from "../../../lib/navigation/salikha-routes";

type SubscriptionContextValue = {
  status: SubscriptionStatus | null;
  expiresAt: string | null;
  graceEndsAt: string | null;
  canManage: boolean;
  canMessage: boolean;
  canRenew: boolean;
  refresh: () => Promise<void>;
};
const Context = createContext<SubscriptionContextValue | null>(null);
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
  const refresh = useCallback(async () => {
    try {
      const profile = await getMe();
      setMembership(
        [
          ...profile.organizerMemberships,
          ...profile.organizerInquiryMemberships,
        ].find((item) => item.id === organizerId),
      );
    } catch {
      /* Keep the last confirmed status until the next refresh. */
    }
  }, [organizerId]);
  useEffect(() => {
    if (!initial) void refresh();
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("clemora:subscription-inactive", refresh);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("clemora:subscription-inactive", refresh);
    };
  }, [initial, refresh]);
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
      Math.max(1000, Math.min(delay + 100, 2147483647)),
    );
    return () => window.clearTimeout(timer);
  }, [membership, expiresAt, graceEndsAt, refresh]);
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
      refresh,
    };
  }, [membership, expiresAt, graceEndsAt, refresh]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function SubscriptionNotice({ organizerId }: { organizerId: string }) {
  const { status, graceEndsAt, canRenew } = useSubscription();
  if (!status || status === "active") return null;
  return (
    <Panel role="status">
      <p>
        {status === "none"
          ? "Subscribe to start."
          : status === "grace"
            ? `You can still send messages${graceEndsAt ? ` until ${new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeZone: "Asia/Manila" }).format(new Date(graceEndsAt))}` : " during the grace period"}.`
            : "Renew to continue."}{" "}
        {!canRenew && "Ask an owner or admin to renew the subscription."}
      </p>
      {canRenew && (
        <ActionLink href={`${organizerWorkspaceHref(organizerId)}/billing`}>
          {status === "none" ? "Subscribe" : "Renew"}
        </ActionLink>
      )}
    </Panel>
  );
}
