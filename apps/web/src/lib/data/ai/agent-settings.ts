import type { AgentProfile } from "@event-management/contracts/ai-agent-settings";
import { request } from "../../http/request";

export const getAgentProfile = () => request<AgentProfile>("/ai/agent-profile");
