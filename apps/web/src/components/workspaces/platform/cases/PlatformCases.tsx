import { useState } from "react";
import {
  Badge,
  Button,
  DataTable,
  FormField,
  Input,
  PageHeader,
  Panel,
  Select,
  Textarea,
} from "@event-management/ui";
import {
  filterPlatformCases,
  type PlatformCase,
  type PlatformOrganizer,
  type PlatformState,
} from "../../../../demo/salikha/platform";
import {
  platformCaseHref,
  platformCasesPath,
  platformOrganizerHref,
} from "../../../../lib/navigation/salikha-routes";
import {
  setOrganizerAccess,
  updatePlatformCase,
} from "../../../../lib/services/salikha/platform-demo";
import { RecentPlatformActivity } from "../audit/PlatformActivity";
import {
  AccessBadge,
  FilterTabs,
  PlatformActionDialog,
} from "../records/PlatformRecords";

const caseTypes = {
  complaint: "Customer complaint",
  "suspected-fraud": "Suspected fraud",
  "flagged-feedback": "Flagged public feedback",
};

const caseStatuses = {
  open: "Open",
  "in-review": "In review",
  resolved: "Resolved",
};

const caseFilters = [
  { value: "all", label: "All cases" },
  { value: "unresolved", label: "Open cases" },
  { value: "resolved", label: "Resolved" },
];

function CaseBadge({ status }: { status: PlatformCase["status"] }) {
  return (
    <Badge
      tone={
        status === "resolved"
          ? "success"
          : status === "in-review"
            ? "info"
            : "warning"
      }
    >
      {caseStatuses[status]}
    </Badge>
  );
}

function CaseDetail({
  record,
  organizer,
  state,
  notify,
}: {
  record: PlatformCase;
  organizer: PlatformOrganizer;
  state: PlatformState;
  notify: (message: string) => void;
}) {
  const [editing, setEditing] = useState<"case" | "restrict" | "restore">();
  const restrict = organizer.access === "allowed";
  const accessLabel = restrict ? "Restrict access" : "Restore access";
  const dialogRestricts = editing === "restrict";
  const accessAction = dialogRestricts ? "Restrict access" : "Restore access";

  return (
    <>
      <a className="platform-back platform-text-link" href={platformCasesPath}>
        ← Cases
      </a>
      <PageHeader title={record.title} description={caseTypes[record.type]} />
      <div className="platform-detail-grid">
        <Panel as="section" title={<h2>Case details</h2>}>
          <dl className="platform-facts">
            <div>
              <dt>Organizer</dt>
              <dd>
                <a
                  className="platform-text-link"
                  href={platformOrganizerHref(organizer.id)}
                >
                  {organizer.name}
                </a>
              </dd>
            </div>
            <div>
              <dt>Status</dt>
              <dd>
                <CaseBadge status={record.status} />
              </dd>
            </div>
            <div>
              <dt>Assignee</dt>
              <dd>{record.assignee ?? "Unassigned"}</dd>
            </div>
            <div>
              <dt>Report</dt>
              <dd>{record.description}</dd>
            </div>
            <div>
              <dt>Evidence</dt>
              <dd>{record.evidence}</dd>
            </div>
            <div>
              <dt>Outcome</dt>
              <dd>{record.outcome || "No outcome recorded."}</dd>
            </div>
          </dl>
          <Button onClick={() => setEditing("case")}>Update case</Button>
        </Panel>
        <div className="platform-stack">
          <Panel as="section" title={<h2>Organizer access</h2>}>
            <div className="platform-access">
              <AccessBadge organizer={organizer} />
              <Button
                variant="secondary"
                onClick={() => setEditing(restrict ? "restrict" : "restore")}
              >
                {accessLabel}
              </Button>
            </div>
          </Panel>
          <Panel as="section" title={<h2>Case activity</h2>}>
            <RecentPlatformActivity
              state={state}
              entries={state.audit
                .filter(({ caseId }) => caseId === record.id)
                .slice(0, 6)}
            />
          </Panel>
        </div>
      </div>
      {editing === "case" && (
        <PlatformActionDialog
          title="Update case"
          intro={record.title}
          submitLabel="Save case"
          onClose={() => setEditing(undefined)}
          onSubmit={(data, reason) => {
            updatePlatformCase(record.id, {
              status: data.get("status") as PlatformCase["status"],
              assignee: String(data.get("assignee") ?? ""),
              outcome: String(data.get("outcome") ?? ""),
              reason,
            });
            notify("Case updated.");
          }}
        >
          <FormField label="Status">
            {(props) => (
              <Select {...props} name="status" defaultValue={record.status}>
                {Object.entries(caseStatuses).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <FormField label="Assignee">
            {(props) => (
              <Input
                {...props}
                name="assignee"
                defaultValue={record.assignee ?? ""}
                maxLength={80}
              />
            )}
          </FormField>
          <FormField
            label="Outcome"
            description="Required when resolving a case."
          >
            {(props) => (
              <Textarea
                {...props}
                name="outcome"
                defaultValue={record.outcome}
                rows={2}
                maxLength={500}
              />
            )}
          </FormField>
        </PlatformActionDialog>
      )}
      {(editing === "restrict" || editing === "restore") && (
        <PlatformActionDialog
          title={accessAction}
          intro={organizer.name}
          submitLabel={accessAction}
          danger={dialogRestricts}
          onClose={() => setEditing(undefined)}
          onSubmit={(_, reason) => {
            setOrganizerAccess(
              organizer.id,
              dialogRestricts ? "restricted" : "allowed",
              reason,
              record.id,
            );
            notify(
              dialogRestricts
                ? "Demo access restricted."
                : "Demo access restored.",
            );
          }}
        />
      )}
    </>
  );
}

export function PlatformCases({
  state,
  recordId,
  initialFilter,
  notify,
}: {
  state: PlatformState;
  recordId?: string;
  initialFilter: string;
  notify: (message: string) => void;
}) {
  const record = state.cases.find(({ id }) => id === recordId);

  const organizer =
    record && state.organizers.find(({ id }) => id === record.organizerId);

  if (record && organizer)
    return (
      <CaseDetail
        record={record}
        organizer={organizer}
        state={state}
        notify={notify}
      />
    );

  return (
    <Panel className="platform-table-panel">
      <FilterTabs
        initial={initialFilter}
        items={caseFilters}
        label="Case status"
      >
        {(filter) => {
          const rows = filterPlatformCases(
            state.cases,
            filter as "all" | "unresolved" | "resolved",
          );

          return (
            <>
              <p className="platform-muted platform-result-count" role="status">
                {rows.length} {rows.length === 1 ? "case" : "cases"}
              </p>
              <DataTable
                label="Cases"
                columns={[
                  {
                    key: "case",
                    header: "Case",
                    cell: (row) => (
                      <a
                        className="platform-record-link"
                        href={platformCaseHref(row.id)}
                      >
                        <strong>{row.title}</strong>
                        <small>{caseTypes[row.type]}</small>
                      </a>
                    ),
                  },
                  {
                    key: "organizer",
                    header: "Organizer",
                    cell: (row) => (
                      <a
                        className="platform-text-link"
                        href={platformOrganizerHref(row.organizerId)}
                      >
                        {
                          state.organizers.find(
                            ({ id }) => id === row.organizerId,
                          )?.name
                        }
                      </a>
                    ),
                  },
                  {
                    key: "status",
                    header: "Status",
                    cell: (row) => <CaseBadge status={row.status} />,
                  },
                  {
                    key: "assignee",
                    header: "Assignee",
                    cell: (row) => row.assignee ?? "Unassigned",
                  },
                ]}
                rows={rows}
                rowKey={(row) => row.id}
                emptyMessage="No cases match this status."
                minWidth={560}
              />
            </>
          );
        }}
      </FilterTabs>
    </Panel>
  );
}
