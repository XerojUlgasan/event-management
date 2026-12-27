import assert from "node:assert/strict";
import test from "node:test";
import {
  adminAiSection,
  adminBookingRequestId,
  adminBookingRequestPath,
  adminKey,
  allowedWorkspacePath,
  appHome,
  customerPaths,
  customerTab,
  guestLoginDestination,
  guestLoginConversationId,
  isStorefrontInquiryLogin,
  loginDestinationLabel,
  loginDestinationWorkspace,
  loginReturnPath,
  organizerEntryPath,
  organizerLoginHref,
  parseOrganizerLoginIntent,
  showsWorkspaceLoginToggle,
  workspaceLoginMode,
  workspaceReturnPath,
} from "../../src/components/app/routes.ts";

const admin = { role: "admin" };

const staff = { role: "staff" };

const customer = { role: "customer" };

const id = "01c8d471-f0c5-4b16-8594-3bb08e497761";

const membership = {
  id,
  slug: "test-organizer",
  name: "Test Organizer",
  role: "admin",
} as const;

const detail = `/app/bookings/${id}`;

test("login returns only authorized destinations with their query and fragment", () => {
  const organizer = { role: "customer", organizerMemberships: [membership] };
  const messages = "/app/messages?conversation=abc";
  const org = `/app/organizers/${id}/messages?conversation=abc`;

  const search = (value: string) => `?next=${encodeURIComponent(value)}`;

  assert.equal(
    loginReturnPath(customer, search(messages), null, "#message"),
    `${messages}#message`,
  );
  assert.equal(
    loginReturnPath(customer, search("/app/home/?filter=recent#bookings")),
    "/app/home/?filter=recent#bookings",
  );
  assert.equal(
    loginReturnPath(
      customer,
      search(`${messages}#embedded`),
      null,
      "#inherited",
    ),
    `${messages}#embedded`,
  );
  assert.equal(
    loginReturnPath(organizer, search(org), null, "#inquiry"),
    `${org}#inquiry`,
  );
  assert.equal(
    loginReturnPath(
      { role: "super_admin" },
      search("/app/platform/cases?filter=open"),
      null,
      "#case",
    ),
    "/app/platform/cases?filter=open#case",
  );
  assert.equal(
    loginReturnPath(customer, search(org), null, "#private"),
    "/app/home",
  );
  assert.equal(
    loginReturnPath(
      customer,
      search("//example.com/app/home"),
      null,
      "#private",
    ),
    "/app/home",
  );
  assert.equal(
    loginReturnPath(customer, search(messages), null, "#login-main"),
    `${messages}#login-main`,
  );
});

test("empty next keeps the existing general sign-in choices", () => {
  assert.equal(showsWorkspaceLoginToggle("?next="), true);
  assert.equal(
    loginReturnPath(customer, "?next=", null, "#private"),
    "/app/events",
  );
});

test("plain login and return paths follow saved platform and organizer access", () => {
  const platform = { role: "super_admin" };
  const workspace = `/app/organizers/${id}`;
  const organizer = {
    role: "admin",
    organizerMemberships: [membership],
  };

  assert.equal(loginReturnPath(platform, ""), "/app/platform");
  assert.equal(loginReturnPath(organizer, ""), "/app/events");
  assert.equal(appHome(customer), "/app/home");
  assert.equal(
    workspaceReturnPath(organizer, `${workspace}/messages`),
    `${workspace}/messages`,
  );
  assert.equal(
    workspaceReturnPath(organizer, "/app/organizers/other/messages"),
    null,
  );
  assert.equal(workspaceReturnPath(organizer, "/app/platform"), null);
  assert.equal(workspaceReturnPath(customer, "/app/platform"), null);
  assert.equal(
    workspaceReturnPath(platform, "/app/platform/organizers"),
    "/app/platform/organizers",
  );
});

test("a saved organizer membership unlocks both modes without changing the account role", () => {
  const workspace = `/app/organizers/${id}`;
  const memberships = [membership];

  for (const role of ["admin", "customer"]) {
    const profile = { role, organizerMemberships: memberships };

    assert.equal(allowedWorkspacePath(profile, "/app/events"), true);
    assert.equal(allowedWorkspacePath(profile, `${workspace}/billing`), true);
    assert.equal(allowedWorkspacePath(profile, "/app/organizers/other"), false);
    assert.equal(allowedWorkspacePath(profile, "/app/ai/agent"), false);
    assert.equal(allowedWorkspacePath(profile, "/app/platform"), false);
    assert.equal(
      loginReturnPath(profile, "?next=%2Fapp%2Fhome%3Fcheckout%3Dstarter"),
      "/app/organizers?setup=1&plan=starter",
    );
  }

  assert.equal(allowedWorkspacePath(customer, workspace), false);
});

test("stored Organizer mode opens the picker while explicit workspace links keep their destination", (t) => {
  const profile = {
    id: "account",
    role: "customer",
    organizerMemberships: [membership],
  };
  const ownerMembership = {
    id: "another-id",
    slug: "another-organizer",
    name: "Another Organizer",
    role: "owner",
  } as const;
  const deepLink = `/app/organizers/${id}/messages?conversation=abc`;
  const next = `?next=${encodeURIComponent(deepLink)}`;
  const preferences = new Map([
    ["salikha:workspace-mode:v1:account", "organizer"],
  ]);

  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: { getItem: (key: string) => preferences.get(key) } },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  });

  assert.equal(loginReturnPath(profile, ""), "/app/events");
  assert.equal(
    appHome({
      ...profile,
      organizerMemberships: [membership, ownerMembership],
    }),
    "/app/organizers",
  );
  assert.equal(loginReturnPath(profile, next), deepLink);
  assert.equal(appHome({ ...profile, organizerMemberships: [] }), "/app/home");
  preferences.set("salikha:workspace-mode:v1:account", "customer");
  assert.equal(loginReturnPath(profile, ""), "/app/events");
});

test("business information is an admin workspace route", () => {
  const path = "/app/business-information";
  assert.equal(adminKey(path), "BusinessInformation");
  assert.equal(allowedWorkspacePath(admin, path), true);
  assert.equal(workspaceReturnPath(admin, path), path);
  assert.equal(allowedWorkspacePath(customer, path), false);
});

test("knowledge catalog is an admin workspace with a role-scoped return path", () => {
  const path = "/app/ai/knowledge";
  assert.equal(adminKey(path), "AI");
  assert.equal(allowedWorkspacePath(admin, path), true);
  assert.equal(workspaceReturnPath(admin, path), path);

  for (const profile of [customer, staff]) {
    assert.equal(allowedWorkspacePath(profile, path), false);
    assert.equal(workspaceReturnPath(profile, path), null);
  }
});

test("agent settings are available only in the admin AI workspace", () => {
  const path = "/app/ai/agent";
  assert.equal(adminAiSection(path), "agent");
  assert.equal(adminKey(path), "AI");
  assert.equal(allowedWorkspacePath(admin, path), true);
  assert.equal(workspaceReturnPath(admin, path), path);

  for (const profile of [customer, staff]) {
    assert.equal(allowedWorkspacePath(profile, path), false);
    assert.equal(workspaceReturnPath(profile, path), null);
  }
});

test("supporting documents stay beside knowledge on the admin AI workspace", () => {
  const path = "/app/ai/documents";
  assert.equal(adminAiSection("/app/ai/knowledge"), "knowledge");
  assert.equal(adminAiSection(path), "documents");
  assert.equal(adminAiSection(`${path}/`), "documents");
  assert.equal(adminKey(path), "AI");
  assert.equal(adminKey("/app/ai/knowledge"), "AI");
  assert.equal(adminKey("/app/ai"), null);
  assert.equal(adminKey(`${path}/extra`), null);
  assert.equal(allowedWorkspacePath(admin, path), true);
  assert.equal(workspaceReturnPath(admin, path), path);

  for (const profile of [customer, staff]) {
    assert.equal(allowedWorkspacePath(profile, path), false);
    assert.equal(workspaceReturnPath(profile, path), null);
  }
});

test("customers browse catalogs while old package links and admin routes remain valid", () => {
  assert.equal(customerPaths.Catalogs, "/app/catalogs");

  for (const path of ["/app/catalogs", "/app/packages"]) {
    assert.equal(customerTab(path), "Catalogs");
    assert.equal(allowedWorkspacePath(customer, path), true);
    assert.equal(
      workspaceReturnPath(customer, `${path}?catalog=services`),
      `${path}?catalog=services`,
    );
  }

  assert.equal(adminKey("/app/packages"), "Packages");
  assert.equal(allowedWorkspacePath(admin, "/app/catalogs"), false);
  assert.equal(allowedWorkspacePath(staff, "/app/catalogs"), false);
});

test("admin booking links open the detail workspace with Bookings selected", () => {
  assert.equal(adminBookingRequestPath(id), detail);
  assert.equal(adminBookingRequestId(detail), id);
  assert.equal(adminBookingRequestId(`${detail}/`), id);
  assert.equal(adminKey(detail), "Bookings");
  assert.equal(adminKey("/app/bookings"), "Bookings");
  assert.equal(allowedWorkspacePath(admin, detail), true);
});

test("customers and removed staff roles cannot enter an admin booking detail path", () => {
  for (const profile of [customer, staff])
    assert.equal(allowedWorkspacePath(profile, detail), false);

  assert.equal(allowedWorkspacePath(customer, "/app/events"), true);
  assert.equal(allowedWorkspacePath(staff, "/app/assignments"), false);

  for (const path of [
    "/app/bookings//",
    `${detail}/staff`,
    "/app/bookings/%2Fmessages",
    "/app/bookings/..",
    "/app/bookings/<invalid>",
  ])
    assert.equal(adminBookingRequestId(path), null);
});

test("sign-in returns to local role-authorized booking links only", () => {
  assert.equal(workspaceReturnPath(admin, detail), detail);
  assert.equal(
    workspaceReturnPath(admin, `${detail}?day=2026-11-20`),
    `${detail}?day=2026-11-20`,
  );

  for (const value of [
    null,
    "https://example.test",
    "//example.test/app/bookings",
    "/app/\\example.test",
    "/login",
    "/app/bookings/../../outside",
  ])
    assert.equal(workspaceReturnPath(admin, value), null);

  assert.equal(workspaceReturnPath(customer, detail), null);
  assert.equal(workspaceReturnPath(staff, detail), null);
  assert.equal(workspaceReturnPath(customer, "/app/events"), "/app/events");
});

test("organizer inbox return can be authorized by a saved membership", () => {
  const inbox = "/app/organizers/inbox?organizer=styled-by-amac";
  const organizer = {
    role: "admin",
    organizerMemberships: [
      { ...membership, slug: "styled-by-amac", name: "Styled by AMAC" },
    ],
  };
  assert.equal(workspaceReturnPath(organizer, inbox), inbox);
  assert.equal(workspaceReturnPath(admin, inbox), null);
  assert.equal(workspaceReturnPath(customer, inbox), null);
  assert.equal(workspaceReturnPath(staff, inbox), null);
});

test("inbox links require a current membership for the selected organizer", () => {
  const profile = {
    ...customer,
    organizerInquiryMemberships: [{ ...membership, role: "customer" as const }],
  };

  const search = (organizer: string) =>
    `?next=${encodeURIComponent(`/app/organizers/inbox/?organizer=${organizer}`)}`;

  for (const key of [id, membership.slug]) {
    assert.equal(
      loginReturnPath(profile, search(key), null, "#thread"),
      `/app/organizers/inbox/?organizer=${key}#thread`,
    );
  }

  assert.equal(
    loginReturnPath(profile, search("former-organizer"), null, "#thread"),
    "/app/home",
  );
});

test("customer storefront continuation preserves existing sign-in destinations", () => {
  const storefront =
    "?storefront=styled-by-amac&collection=packages&listing=garden";
  const inquiry = "/o/styled-by-amac/packages/garden?inquiry=resume";

  assert.equal(isStorefrontInquiryLogin(storefront), true);
  assert.equal(
    isStorefrontInquiryLogin(`${storefront}&guest=existing-chat`),
    false,
  );
  assert.equal(loginReturnPath(customer, storefront, inquiry), inquiry);
  assert.equal(loginReturnPath(customer, storefront), "/app/home");
  assert.equal(loginReturnPath(admin, storefront, inquiry), inquiry);
  assert.equal(loginReturnPath(customer, "", inquiry), "/app/events");
  assert.equal(loginReturnPath(admin, ""), "/app/overview");
  assert.equal(
    loginReturnPath(customer, `${storefront}&book=legacy`, inquiry),
    "/app/home?book=legacy",
  );
  assert.equal(
    loginReturnPath(customer, `${storefront}&booking=resume`, inquiry),
    "/app/home?booking=resume",
  );
  assert.equal(
    loginReturnPath(customer, `${storefront}&next=%2Fapp%2Fevents`, inquiry),
    "/app/events",
  );
});

test("organizer sign-in returns customers to the resolver or planned account setup", () => {
  const open = { action: "open" } as const;
  const create = { action: "create", plan: "studio" } as const;

  assert.equal(organizerLoginHref(open), "/login");
  assert.equal(organizerLoginHref(create), "/login");
  assert.equal(loginReturnPath(customer, "?organizer=open"), "/app/organizers");
  assert.equal(
    loginReturnPath(customer, "?organizer=create&plan=studio"),
    "/app/organizers?setup=1&plan=studio",
  );
  assert.equal(
    loginReturnPath(customer, "?organizer=create&plan=starter"),
    "/app/organizers?setup=1&plan=starter",
  );
  assert.equal(loginReturnPath(admin, "?organizer=open"), "/app/overview");
  assert.equal(organizerEntryPath(open), "/app/organizers");
  assert.equal(
    organizerEntryPath(create),
    "/app/organizers?setup=1&plan=studio",
  );
});

test("organizer entries reject unsupported actions, plan values, and competing sign-in intents", () => {
  for (const search of [
    "?organizer=review",
    "?organizer=create&plan=unknown",
    "?organizer=open&plan=starter",
    "?organizer=open&organizer=create",
    "?organizer=create&plan=starter&plan=studio",
    "?organizer=open&guest=existing-chat",
    "?organizer=open&storefront=styled-by-amac",
  ])
    assert.equal(parseOrganizerLoginIntent(search), null, search);

  assert.equal(
    loginReturnPath(customer, "?organizer=open&next=%2Fapp%2Fevents"),
    "/app/events",
  );
  assert.equal(
    loginReturnPath(customer, "?organizer=open&booking=resume"),
    "/app/home?booking=resume",
  );
  assert.equal(
    loginReturnPath(customer, "?organizer=create&plan=unknown"),
    "/app/home",
  );
});

test("plain sign-in offers both workspaces and explicit choices select the landing page", () => {
  assert.equal(showsWorkspaceLoginToggle(""), true);
  assert.equal(showsWorkspaceLoginToggle("?mode=register"), true);

  for (const role of ["customer", "organizer"]) {
    const search = `?workspace=${role}`;
    assert.equal(workspaceLoginMode(search), role);
    assert.equal(showsWorkspaceLoginToggle(search), true);
    assert.equal(
      loginReturnPath({ role: "super_admin" }, search),
      "/app/platform",
    );
  }

  assert.equal(loginReturnPath(customer, "?workspace=customer"), "/app/events");
  assert.equal(
    loginReturnPath(customer, "?workspace=organizer"),
    "/app/organizers",
  );
  assert.equal(allowedWorkspacePath(customer, "/app/organizers"), true);
  assert.equal(allowedWorkspacePath(customer, `/app/organizers/${id}`), false);
  assert.equal(loginReturnPath(admin, "?workspace=customer"), "/app/overview");
});

test("explicit organizer, storefront, and inquiry links bypass the workspace toggle", () => {
  for (const search of [
    "?guest=conversation",
    "?book=package",
    "?booking=resume",
    "?organizer=create&plan=studio",
    "?storefront=test-organizer",
    "?next=%2Fapp%2Fevents",
  ])
    assert.equal(showsWorkspaceLoginToggle(search), false, search);

  const inquiry = "/o/test-organizer?inquiry=resume";
  assert.equal(
    loginReturnPath(
      customer,
      "?storefront=test-organizer&workspace=organizer",
      inquiry,
    ),
    inquiry,
  );
  assert.equal(
    loginReturnPath(
      customer,
      "?workspace=organizer&next=%2Fapp%2Fmessages%3Fconversation%3Dsaved",
    ),
    "/app/messages?conversation=saved",
  );
  assert.equal(
    workspaceLoginMode("?workspace=customer&workspace=organizer"),
    null,
  );
});

test("an inquiry-only customer can return to messages without gaining management access", () => {
  const profile = {
    ...customer,
    organizerInquiryMemberships: [{ ...membership, role: "customer" as const }],
  };
  const workspace = `/app/organizers/${id}`;
  const messages = `${workspace}/messages?inquiry=saved`;

  assert.equal(
    loginReturnPath(profile, `?next=${encodeURIComponent(messages)}`),
    messages,
  );
  assert.equal(allowedWorkspacePath(profile, `${workspace}/billing`), false);
  assert.equal(allowedWorkspacePath(profile, `${workspace}/settings`), false);
});

test("setup session recovery preserves context on the exact local route", () => {
  const setup = `/app/organizers?setup=1&organizerId=${id}&plan=starter&return=payment`;
  const search = `?next=${encodeURIComponent(setup)}`;

  assert.equal(loginReturnPath(customer, search), setup);
  assert.equal(loginReturnPath(admin, search), setup);
  assert.equal(
    workspaceReturnPath(
      customer,
      `/organizers/start?organizerId=${id}&return=payment&plan=starter`,
    ),
    setup,
  );
  assert.equal(
    loginReturnPath({ role: "super_admin" }, search),
    "/app/platform",
  );
  assert.equal(
    workspaceReturnPath(customer, "/app/home?checkout=starter&return=payment"),
    "/app/organizers?setup=1&return=payment",
  );
  assert.equal(
    workspaceReturnPath(customer, "/app/home?book=package"),
    "/app/home?book=package",
  );

  for (const path of [
    "https://other.test/organizers/start",
    "//other.test/organizers/start",
    "/organizers/start/elsewhere",
    "/organizers/start/../start",
    "/app/home/../../organizers/start",
  ])
    assert.equal(workspaceReturnPath(customer, path), null, path);
});

test("Starter intent preserves protected returns and existing login precedence", () => {
  const profile = { role: "customer", organizerMemberships: [membership] };
  const setup = "/app/organizers?setup=1&plan=starter#details";
  assert.equal(
    loginReturnPath(profile, `?next=${encodeURIComponent(setup)}`),
    setup,
  );
  assert.equal(
    loginDestinationLabel("/login?starter=1"),
    "your organizer workspace",
  );
  assert.equal(showsWorkspaceLoginToggle("?starter=1"), false);
  assert.equal(loginReturnPath(profile, "?starter=1&starter=1"), "/app/events");
  assert.equal(loginReturnPath(profile, "?starter=unknown"), "/app/events");
  assert.equal(
    loginReturnPath(profile, "?starter=1&next=%2Fapp%2Fhome"),
    "/app/home",
  );
  assert.equal(
    loginReturnPath(profile, "?starter=1&organizer=create&plan=starter"),
    "/app/organizers?setup=1&plan=starter",
  );
  assert.equal(
    loginReturnPath(profile, "?starter=1&booking=resume"),
    "/app/home?booking=resume",
  );
  assert.equal(
    loginReturnPath(profile, "?starter=1&workspace=organizer"),
    "/app/organizers",
  );
  assert.equal(
    loginReturnPath(
      profile,
      "?starter=1&storefront=test",
      "/app/home?organizer=test",
    ),
    "/app/home?organizer=test",
  );
  assert.equal(
    loginReturnPath(
      profile,
      "?next=%2Fapp%2Fhome%3Fcheckout%3Dstarter%26return%3Dpayment",
    ),
    "/app/organizers?setup=1&return=payment",
  );
});

test("the Starter new tab marker resolves like the Starter dialog", () => {
  const marker = "/login?starter=1";

  for (const [profile, expected] of [
    [{ role: "super_admin" }, "/app/platform"],
    [
      {
        role: "customer",
        organizerMemberships: [{ ...membership, setupRequired: true }],
      },
      `/app/organizers/${id}/setup`,
    ],
    [
      { role: "customer", organizerMemberships: [membership] },
      `/app/organizers/${id}/billing`,
    ],
    [{ role: "customer" }, "/app/organizers?setup=1&plan=starter"],
    [admin, "/app/organizers?setup=1&plan=starter"],
  ] as [Parameters<typeof loginReturnPath>[0], string][]) {
    assert.equal(loginReturnPath(profile, marker), expected);
  }

  assert.equal(
    loginReturnPath(customer, "/login?starter=1&starter=1"),
    "/app/home",
  );
  assert.equal(loginReturnPath(customer, "/login"), "/app/home");
});

test("a login destination selects its matching workspace", () => {
  for (const path of [
    "/app/organizers",
    "/app/organizers?setup=1",
    `/app/organizers/${id}/messages`,
    "/login?starter=1",
  ])
    assert.equal(loginDestinationWorkspace(path), "organizer", path);

  for (const path of [
    undefined,
    null,
    "/app/messages",
    "/app/home?storefront=test-organizer",
    "/app/platform/organizers",
    "/app/organizers-guide",
    "/login?guest=private-id",
  ])
    assert.equal(loginDestinationWorkspace(path), "customer", String(path));
});

test("saved login destinations receive safe labels", () => {
  assert.equal(
    loginDestinationLabel("/login?guest=private-id"),
    "your conversation",
  );
  assert.equal(loginDestinationLabel("/app/bookings"), "Bookings");
  assert.equal(loginDestinationLabel("/private-id"), "your requested page");
});

test("guest login markers encode the conversation and receive a private label", () => {
  const id = "private/id +&?#";
  const destination = guestLoginDestination(id);

  assert.equal(destination, "/login?guest=private%2Fid%20%2B%26%3F%23");
  assert.equal(guestLoginConversationId(destination), id);
  assert.equal(loginDestinationLabel(destination), "your conversation");

  for (const other of [
    "?guest=private",
    "/app/messages?guest=private",
    "/login?guest=",
    "/login?guest=one&guest=two",
    "/login?guest=private&next=%2Fapp%2Fhome",
    "https://example.test/login?guest=private",
  ]) {
    assert.equal(guestLoginConversationId(other), null);
    assert.notEqual(loginDestinationLabel(other), "your conversation");
  }

  assert.equal(
    loginDestinationLabel("/app/messages?conversation=private"),
    "Messages",
  );
});
