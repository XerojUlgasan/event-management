import {
  createPlatformSeed,
  DEMO_TODAY,
  getSubscriptionStatus,
  type PlatformAccess,
  type PlatformAudit,
  type PlatformCase,
  type PlatformPlan,
  type PlatformState,
  type PlatformVerification,
} from "../../../demo/salikha/platform.ts";

const key = "salikha.platform-prototype.v1";
const eventName = "salikha:platform-prototype-changed";

const seed = createPlatformSeed();

let cachedRaw: string | null = null;
let cachedState: PlatformState = seed;

export function getPlatformSeed(): PlatformState {
  return seed;
}

export function getPlatformState(): PlatformState {
  if (typeof window === "undefined") return seed;

  let raw: string | null;

  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return seed;
  }

  if (raw === cachedRaw) return cachedState;

  if (!raw) {
    cachedRaw = null;
    cachedState = seed;

    return seed;
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray((parsed as PlatformState).organizers) ||
      !Array.isArray((parsed as PlatformState).cases) ||
      !Array.isArray((parsed as PlatformState).audit)
    )
      throw new Error("Invalid demo state");

    cachedRaw = raw;
    cachedState = parsed as PlatformState;

    return cachedState;
  } catch {
    cachedRaw = raw;
    cachedState = seed;

    return seed;
  }
}

export function subscribePlatformState(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};

  const onStorage = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };

  window.addEventListener(eventName, listener);
  window.addEventListener("storage", onStorage);

  return () => {
    window.removeEventListener(eventName, listener);
    window.removeEventListener("storage", onStorage);
  };
}

function label(value: string): string {
  const text =
    value === "pending" ? "pending review" : value.replaceAll("-", " ");

  return text[0]!.toUpperCase() + text.slice(1);
}

function required(value: string, field: string): string {
  const trimmed = value.trim();

  if (!trimmed) throw new Error(`${field} is required.`);

  return trimmed;
}

function validDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

function mutate(
  organizerId: string,
  record: string,
  action: string,
  reason: string,
  update: (state: PlatformState) => {
    state: PlatformState;
    transition: string;
  },
  caseId?: string,
): PlatformState {
  if (typeof window === "undefined")
    throw new Error("The prototype is available in a browser only.");

  const why = required(reason, "Reason");
  const current = getPlatformState();

  if (!current.organizers.some((item) => item.id === organizerId))
    throw new Error("Organizer not found.");

  if (
    caseId &&
    !current.cases.some(
      (item) => item.id === caseId && item.organizerId === organizerId,
    )
  )
    throw new Error("Case does not belong to this organizer.");

  const result = update(current);
  const audit: PlatformAudit = {
    id: crypto.randomUUID(),
    actor: "Demo Super Admin",
    timestamp: new Date().toISOString(),
    organizerId,
    record,
    action,
    transition: result.transition,
    reason: why,
    ...(caseId ? { caseId } : {}),
  };
  const next = { ...result.state, audit: [audit, ...current.audit] };
  const raw = JSON.stringify(next);

  try {
    window.localStorage.setItem(key, raw);
  } catch {
    throw new Error(
      "Could not save this demo change. Check browser storage settings.",
    );
  }

  cachedRaw = raw;
  cachedState = next;
  window.dispatchEvent(new Event(eventName));

  return next;
}

export function reviewOrganizer(
  id: string,
  verification: PlatformVerification,
  reason = "",
): PlatformState {
  if (
    !["pending", "verified", "changes-requested", "rejected"].includes(
      verification,
    )
  )
    throw new Error("Invalid verification status.");

  const reviewReason =
    reason.trim() ||
    (verification === "verified" ? "Verified in the demo" : "");

  return mutate(
    id,
    "Organizer verification",
    "Review verification",
    reviewReason,
    (state) => {
      const current = state.organizers.find((item) => item.id === id)!;

      if (current.verification === verification)
        throw new Error("Choose a different verification status.");

      return {
        state: {
          ...state,
          organizers: state.organizers.map((item) =>
            item.id === id
              ? { ...item, verification, verificationNote: reviewReason }
              : item,
          ),
        },
        transition: `${label(current.verification)} → ${label(verification)}`,
      };
    },
  );
}

export function setSubscription(
  id: string,
  input: {
    operation: "assign" | "extend" | "renew";
    plan?: PlatformPlan;
    expiresOn: string;
    reason: string;
  },
): PlatformState {
  return mutate(
    id,
    "Subscription",
    `${label(input.operation)} subscription`,
    input.reason,
    (state) => {
      const current = state.organizers.find((item) => item.id === id)!;

      const status = getSubscriptionStatus(current);

      if (!validDate(input.expiresOn) || input.expiresOn <= DEMO_TODAY)
        throw new Error("Expiry must be a valid date after the demo date.");

      if (
        input.operation === "assign" &&
        (status !== "unassigned" ||
          !input.plan ||
          !["starter", "studio"].includes(input.plan))
      )
        throw new Error("Assign a plan only when none is assigned.");

      if (
        input.operation === "extend" &&
        (status === "unassigned" ||
          status === "expired" ||
          !current.expiresOn ||
          input.expiresOn <= current.expiresOn)
      )
        throw new Error(
          "Extend an active plan to a date after its current expiry.",
        );

      if (input.operation === "renew" && status !== "expired")
        throw new Error("Renew only an expired plan.");

      if (!["assign", "extend", "renew"].includes(input.operation))
        throw new Error("Invalid subscription operation.");

      const plan = input.operation === "assign" ? input.plan! : current.plan;
      const startsOn =
        input.operation === "extend" ? current.startsOn : DEMO_TODAY;

      return {
        state: {
          ...state,
          organizers: state.organizers.map((item) =>
            item.id === id
              ? { ...item, plan, startsOn, expiresOn: input.expiresOn }
              : item,
          ),
        },
        transition: `${current.plan ?? "unassigned"} (${current.expiresOn ?? "no expiry"}) → ${plan} (${input.expiresOn})`,
      };
    },
  );
}

export function setOrganizerAccess(
  id: string,
  access: PlatformAccess,
  reason: string,
  caseId?: string,
): PlatformState {
  if (!["allowed", "restricted"].includes(access))
    throw new Error("Invalid access status.");

  return mutate(
    id,
    "Organizer access",
    access === "restricted" ? "Restrict access" : "Restore access",
    reason,
    (state) => {
      const current = state.organizers.find((item) => item.id === id)!;

      if (current.access === access)
        throw new Error("Choose a different access status.");

      return {
        state: {
          ...state,
          organizers: state.organizers.map((item) =>
            item.id === id ? { ...item, access } : item,
          ),
        },
        transition: `${label(current.access)} → ${label(access)}`,
      };
    },
    caseId,
  );
}

export function updatePlatformCase(
  id: string,
  input: {
    status?: PlatformCase["status"];
    assignee?: string | null;
    outcome?: string;
    reason: string;
  },
): PlatformState {
  const found = getPlatformState().cases.find((item) => item.id === id);

  if (!found) throw new Error("Case not found.");

  return mutate(
    found.organizerId,
    `Case ${id}`,
    "Update case",
    input.reason,
    (state) => {
      const current = state.cases.find((item) => item.id === id)!;

      const status = input.status ?? current.status;

      if (!["open", "in-review", "resolved"].includes(status))
        throw new Error("Invalid case status.");

      const outcome =
        input.outcome === undefined ? current.outcome : input.outcome.trim();

      if (status === "resolved" && !outcome)
        throw new Error("An outcome is required to resolve a case.");

      const assignee =
        input.assignee === undefined
          ? current.assignee
          : input.assignee?.trim() || null;

      if (
        status === current.status &&
        outcome === current.outcome &&
        assignee === current.assignee
      )
        throw new Error("Change the case before saving.");

      return {
        state: {
          ...state,
          cases: state.cases.map((item) =>
            item.id === id ? { ...item, status, outcome, assignee } : item,
          ),
        },
        transition: `Status: ${label(current.status)} → ${label(status)}; assignee: ${current.assignee ?? "unassigned"} → ${assignee ?? "unassigned"}; outcome: ${current.outcome || "none"} → ${outcome || "none"}`,
      };
    },
    id,
  );
}
