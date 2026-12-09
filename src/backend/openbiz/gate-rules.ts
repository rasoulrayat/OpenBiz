import { OPENBIZ_MESSAGES } from "./messages";

export interface ToolPattern {
  readonly namespace: string;
  readonly tool: string;
}

export interface GateDenyRule {
  readonly code: string;
  readonly message: string;
  readonly patterns: readonly ToolPattern[];
}

export const OWNED_AGENT_PROFILE_EDIT_TOOLS: readonly ToolPattern[] = [
  { namespace: "openbot", tool: "update_agents" },
  { namespace: "openbot", tool: "set_browser_profile" },
  { namespace: "openbot", tool: "add_agent_folders" },
  { namespace: "openbot", tool: "set_commit_co_author" },
  { namespace: "openbot", tool: "start_new_chat" },
  { namespace: "openbot", tool: "interrupt_agent" },
  { namespace: "openbot", tool: "create_routine" },
  { namespace: "openbot", tool: "update_routine" },
  { namespace: "openbot", tool: "delete_routine" },
  { namespace: "openbot", tool: "test_routine" },
  { namespace: "openbot", tool: "create_webhook_routine" },
  { namespace: "openbot", tool: "update_webhook_routine" },
  { namespace: "openbot", tool: "connect_routine_agents" },
  { namespace: "openbot", tool: "disconnect_routine_agents" },
  { namespace: "openbot", tool: "edit_workflow" },
  { namespace: "openbot", tool: "delete_workflow" },
  { namespace: "openbot", tool: "run_workflow" },
  { namespace: "openbot", tool: "create_skill" },
  { namespace: "openbot", tool: "revise_skill" },
  { namespace: "openbot", tool: "install_local_skill" },
  { namespace: "openbot", tool: "uninstall_skill" },
  { namespace: "openbot", tool: "set_skill_enabled" },
  { namespace: "openbot", tool: "save_mcp_server" },
  { namespace: "openbot", tool: "remove_mcp_server" },
  { namespace: "openbot", tool: "set_mcp_server_enabled" },
  { namespace: "openbot", tool: "save_api_key" },
  { namespace: "openbot", tool: "remove_api_key" },
  { namespace: "openbot", tool: "request_api_key" },
  { namespace: "openbot", tool: "create_server_install_command" },
  { namespace: "openbot", tool: "create_channel" },
  { namespace: "openbot", tool: "update_channel" },
  { namespace: "openbot", tool: "channel_add_member" },
  { namespace: "openbot", tool: "update_profile" },
  { namespace: "openbot", tool: "update_agent*" },
  { namespace: "openbot", tool: "set_instructions" },
  { namespace: "openbot", tool: "update_instructions" },
  { namespace: "openbot", tool: "set_rules" },
  { namespace: "openbot", tool: "update_rules" },
  { namespace: "openbot", tool: "create_agent" },
  { namespace: "openbot", tool: "delete_agent" },
  { namespace: "openbot", tool: "set_backdrop" },
  { namespace: "openbot", tool: "channel_set_instructions" },
  { namespace: "openbot", tool: "channel_*_routine" },
  { namespace: "openbot", tool: "channel_remove_member" },
  { namespace: "openbot", tool: "channel_transfer" },
  { namespace: "openbot", tool: "assign_agent_section" },
  { namespace: "openbot", tool: "set_memory_inclusion" },
  { namespace: "openbot", tool: "set_environment" },
  { namespace: "openbot", tool: "save_vault_item" },
  { namespace: "openbot_browser", tool: "save_vault_item" },
  { namespace: "*", tool: "edit_agent_*" },
];

export const OWNED_AGENT_OUTBOUND_SEND_TOOLS: readonly ToolPattern[] = [
  { namespace: "openbot_browser", tool: "*" },
  { namespace: "openbot", tool: "messaging_post" },
  { namespace: "openbot", tool: "send_to_channel" },
  { namespace: "openbot", tool: "channel_reply" },
  { namespace: "openbot", tool: "send_gmail_draft" },
  { namespace: "openbot", tool: "publish_site" },
  { namespace: "openbot", tool: "replace_site" },
  { namespace: "openbot", tool: "delete_site" },
  { namespace: "openbot", tool: "send_feedback" },
  { namespace: "*", tool: "send_email" },
  { namespace: "*", tool: "*_send_email" },
  { namespace: "*", tool: "email_send*" },
  { namespace: "gmail", tool: "*send*" },
  { namespace: "email", tool: "*send*" },
  { namespace: "outlook", tool: "*send*" },
  { namespace: "telegram", tool: "*send*" },
  { namespace: "whatsapp", tool: "*send*" },
  { namespace: "slack", tool: "*send*" },
  { namespace: "slack", tool: "*post*" },
  { namespace: "discord", tool: "*send*" },
  { namespace: "*", tool: "send_telegram*" },
  { namespace: "*", tool: "send_whatsapp*" },
  { namespace: "*", tool: "send_slack*" },
  { namespace: "*", tool: "send_discord*" },
  { namespace: "*", tool: "send_sms" },
];

export const OWNED_AGENT_RAW_DATA_TOOLS: readonly ToolPattern[] = [
  { namespace: "openbot", tool: "list_tables" },
  { namespace: "openbot", tool: "query_data" },
  { namespace: "openbot", tool: "execute_data" },
  { namespace: "openbot", tool: "delete_table" },
  { namespace: "openbot", tool: "crm_find" },
  { namespace: "openbot", tool: "crm_customer" },
  { namespace: "openbot", tool: "crm_payments" },
  { namespace: "openbot", tool: "crm_propose" },
  { namespace: "openbot", tool: "data_query" },
  { namespace: "openbot", tool: "data_execute" },
  { namespace: "openbot", tool: "data_*" },
  { namespace: "sqlite", tool: "*" },
  { namespace: "*", tool: "execute_sql" },
  { namespace: "*", tool: "run_sql" },
  { namespace: "*", tool: "sql_query" },
];

export const OWNED_AGENT_DESTRUCTIVE_TOOLS: readonly ToolPattern[] = [
  { namespace: "*", tool: "delete_*" },
  { namespace: "*", tool: "*_delete" },
  { namespace: "*", tool: "*_delete_*" },
  { namespace: "*", tool: "drop_*" },
  { namespace: "*", tool: "purge_*" },
];

export const OWNED_AGENT_DENY_RULES: readonly GateDenyRule[] = [
  {
    code: "openbiz.profile_edit_denied",
    message: OPENBIZ_MESSAGES.profileEditDenied,
    patterns: OWNED_AGENT_PROFILE_EDIT_TOOLS,
  },
  {
    code: "openbiz.outbound_send_denied",
    message: OPENBIZ_MESSAGES.outboundSendDenied,
    patterns: OWNED_AGENT_OUTBOUND_SEND_TOOLS,
  },
  { code: "openbiz.raw_data_denied", message: OPENBIZ_MESSAGES.rawDataDenied, patterns: OWNED_AGENT_RAW_DATA_TOOLS },
  {
    code: "openbiz.destructive_denied",
    message: OPENBIZ_MESSAGES.destructiveDenied,
    patterns: OWNED_AGENT_DESTRUCTIVE_TOOLS,
  },
];

function wildcardMatches(pattern: string, value: string): boolean {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

export function toolMatches(pattern: ToolPattern, namespace: string, tool: string): boolean {
  return wildcardMatches(pattern.namespace, namespace) && wildcardMatches(pattern.tool, tool);
}

export function firstDenyRule(rules: readonly GateDenyRule[], namespace: string, tool: string): GateDenyRule | null {
  return rules.find((rule) => rule.patterns.some((pattern) => toolMatches(pattern, namespace, tool))) ?? null;
}
