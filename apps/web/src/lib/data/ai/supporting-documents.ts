import type {
  SupportingDocument,
  SupportingDocumentSearchResponse,
  SupportingDocumentsResponse,
} from "@event-management/contracts/supporting-documents";
import { request } from "../../http/request";

export type SupportingDocumentsClient = {
  list: () => Promise<SupportingDocumentsResponse>;
  upload: (file: File) => Promise<SupportingDocument>;
  retry: (id: string) => Promise<SupportingDocument>;
  delete: (id: string) => Promise<void>;
  search: (query: string) => Promise<SupportingDocumentSearchResponse>;
};

function createSupportingDocumentsClient(
  path: string,
): SupportingDocumentsClient {
  return {
    list: () => request<SupportingDocumentsResponse>(path),
    upload: (file) => {
      const body = new FormData();
      body.set("file", file);

      return request<SupportingDocument>(path, body);
    },
    retry: (id) =>
      request<SupportingDocument>(
        `${path}/${encodeURIComponent(id)}/retry`,
        undefined,
        undefined,
        "POST",
      ),
    delete: (id) =>
      request<void>(
        `${path}/${encodeURIComponent(id)}`,
        undefined,
        undefined,
        "DELETE",
      ),
    search: (query) =>
      request<SupportingDocumentSearchResponse>(`${path}/search`, { query }),
  };
}

export const adminSupportingDocumentsClient = createSupportingDocumentsClient(
  "/admin/ai/documents",
);

export const {
  list: listSupportingDocuments,
  upload: uploadSupportingDocument,
  retry: retrySupportingDocument,
  delete: deleteSupportingDocument,
  search: searchSupportingDocuments,
} = adminSupportingDocumentsClient;

export function organizerSupportingDocumentsClient(slug: string) {
  return createSupportingDocumentsClient(
    `/organizer-workspaces/${encodeURIComponent(slug)}/supporting-documents`,
  );
}
