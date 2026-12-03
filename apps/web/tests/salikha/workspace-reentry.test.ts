import assert from "node:assert/strict";
import { test } from "node:test";
import { loginReturnPath } from "../../src/components/app/routes";
import {
  demoBusinessHref,
  demoAccountOwnerId,
  getManagedDemoOrganizers,
} from "../../src/lib/services/salikha/person";
import {
  seedOrganizers,
  type DemoOrganizer,
} from "../../src/demo/salikha/organizers";

test("workspace entry follows the managed count, including unpaid workspaces", () => {
  const unpaid: DemoOrganizer = {
    ...seedOrganizers[2],
    id: "new/id",
    ownerId: "visitor",
    plan: null,
    slug: null,
  };
  assert.equal(demoBusinessHref([]), "/organizers/start");
  assert.equal(demoBusinessHref([unpaid]), "/app/organizers/new%2Fid");
  assert.equal(
    demoBusinessHref([unpaid, seedOrganizers[0]]),
    "/app/organizers",
  );
});

test("account workspaces stay distinct from other accounts and demo people", () => {
  const a = demoAccountOwnerId("a");
  const b = demoAccountOwnerId("b");
  const workspace = {
    ...seedOrganizers[2],
    id: "account-workspace",
    ownerId: a,
  };
  const all = [...seedOrganizers, workspace];
  assert.deepEqual(
    getManagedDemoOrganizers(a, all).map(({ id }) => id),
    ["account-workspace"],
  );
  assert.deepEqual(getManagedDemoOrganizers(b, all), []);
  assert.equal(getManagedDemoOrganizers("visitor", all).length, 0);
  assert.equal(demoBusinessHref([], a), "/organizers/start?account=1");
  assert.equal(
    demoBusinessHref([workspace, workspace], a),
    "/app/organizers?account=1",
  );
});

test("signing in from Open my workspace resolves an existing unpaid account workspace", () => {
  const owner = demoAccountOwnerId("returning-customer");
  const workspace: DemoOrganizer = {
    ...seedOrganizers[2],
    id: "unpaid-workspace",
    ownerId: owner,
    plan: null,
    slug: null,
  };

  assert.equal(
    loginReturnPath({ role: "customer" }, "?organizer=open"),
    "/app/organizers?account=1",
  );
  assert.equal(
    demoBusinessHref(
      getManagedDemoOrganizers(owner, [...seedOrganizers, workspace]),
      owner,
    ),
    "/app/organizers/unpaid-workspace",
  );
});

test("the preview organizer opens its seeded dashboard in a fresh browser", () => {
  const profileId = "preview-organizer";
  const owner = demoAccountOwnerId(profileId);
  const customer = demoAccountOwnerId("customer");
  const managed = getManagedDemoOrganizers(owner, seedOrganizers, profileId);

  assert.equal(
    demoBusinessHref(managed, owner),
    "/app/organizers/styled-by-amac",
  );
  assert.deepEqual(
    getManagedDemoOrganizers(customer, seedOrganizers, profileId),
    [],
  );
  assert.deepEqual(getManagedDemoOrganizers(owner, seedOrganizers, ""), []);

  const reassigned = { ...seedOrganizers[0], ownerId: customer };
  assert.deepEqual(
    getManagedDemoOrganizers(owner, [reassigned], profileId),
    [],
  );
});

test("demo people see their own fixtures and earlier browser workspaces", () => {
  const legacy = { ...seedOrganizers[2], id: "previously-created" };
  const created = { ...legacy, id: "new", ownerId: "organizer" as const };
  const all = [...seedOrganizers, legacy, created];
  assert.deepEqual(
    getManagedDemoOrganizers("visitor", all).map(({ id }) => id),
    ["previously-created"],
  );
  assert.deepEqual(
    getManagedDemoOrganizers("organizer", all).map(({ id }) => id),
    ["styled-by-amac", "luna-events", "haraya-gatherings", "new"],
  );
});
