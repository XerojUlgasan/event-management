import type {
  StaffTimeline,
  StaffTimelineCompletion,
} from "@event-management/contracts/event-preparation";
import { request } from "../../http/request";

export function getStaffTimeline(token: string) {
  return request<StaffTimeline>(
    "/staff-timeline",
    undefined,
    token,
    "GET",
    undefined,
    "omit",
  );
}

export function saveStaffTimelineCompletion(
  token: string,
  action: StaffTimelineCompletion,
) {
  return request<StaffTimeline["activities"][number]>(
    "/staff-timeline",
    action,
    token,
    "POST",
    undefined,
    "omit",
  );
}
