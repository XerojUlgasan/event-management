export type WorkflowScopeDetail = {
  label: string;
  value: string;
  key?: string;
};

export const scopeDetail = (
  label: string,
  value?: string | number | null,
  key?: string,
): WorkflowScopeDetail => ({
  label,
  value: value == null ? "Not provided" : String(value),
  ...(key && { key }),
});
