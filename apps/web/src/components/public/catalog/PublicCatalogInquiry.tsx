import { NotificationProvider } from "@event-management/ui";
import { AuthProvider } from "../../../lib/auth/AuthProvider";
import { StorefrontInquiry } from "../../booking-requests/StorefrontInquiry";
import type { ComponentProps } from "react";

export function PublicCatalogInquiry(
  props: ComponentProps<typeof StorefrontInquiry>,
) {
  return (
    <NotificationProvider>
      <AuthProvider revalidateSignedOut>
        <StorefrontInquiry {...props} />
      </AuthProvider>
    </NotificationProvider>
  );
}
