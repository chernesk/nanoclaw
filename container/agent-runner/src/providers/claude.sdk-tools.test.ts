import { describe, it, expect } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Snapshot of every builtin tool input schema the installed Agent SDK ships
 * (node_modules/@anthropic-ai/claude-agent-sdk/sdk-tools.d.ts), as of the SDK
 * version pinned in package.json.
 *
 * Not exhaustive of every runtime-callable tool_name — a few real tools
 * (SendMessage, TeamCreate, TeamDelete) don't get a generated Input interface
 * here and are tracked by hand in SDK_DISALLOWED_TOOLS / TOOL_ALLOWLIST in
 * claude.ts instead. But this file does cover the exact category that has
 * bitten us twice: SDK-internal "system" tools (CronCreate/CronList/
 * ScheduleWakeup, then RemoteTrigger even after that first fix) that bypass
 * allowedTools/disallowedTools filtering and reach headless containers with
 * no Remote Control link, failing with a confusing account-link error.
 *
 * When this test fails, the SDK bump added or removed a builtin tool schema.
 * Diff the new interface list against KNOWN_SDK_TOOL_INTERFACES below and
 * decide whether the new tool should be reachable from a NanoClaw container:
 *   - PreToolUse (createPreToolUseHook in claude.ts) is allowlist-based, so a
 *     new tool is already blocked by default — no runtime risk either way.
 *   - If it should be reachable: add its runtime tool_name to TOOL_ALLOWLIST.
 *   - If not (the common case for SDK-internal tools): no action needed
 *     beyond acknowledging it — optionally add it to SDK_DISALLOWED_TOOLS for
 *     a clearer stopReason and to keep it out of the model's tool list.
 * Either way, update KNOWN_SDK_TOOL_INTERFACES to match so this test is the
 * next tripwire, not this one recurring.
 */
const KNOWN_SDK_TOOL_INTERFACES = [
  'Agent',
  'Artifact',
  'AskUserQuestion',
  'Bash',
  'ClaudeDesign',
  'CronCreate',
  'CronDelete',
  'CronList',
  'EnterPlanMode',
  'EnterWorktree',
  'ExitPlanMode',
  'ExitWorktree',
  'FileEdit',
  'FileRead',
  'FileWrite',
  'Glob',
  'Grep',
  'ListMcpResources',
  'Mcp',
  'Monitor',
  'NotebookEdit',
  'Projects',
  'ProposeGoal',
  'ProposeSkills',
  'PushNotification',
  'REPL',
  'ReadMcpResource',
  'ReadMcpResourceDir',
  'ReadNotifications',
  'RefreshMcpTools',
  'RemoteTrigger',
  'ReportFindings',
  'ScheduleWakeup',
  'SendFeedback',
  'ShowOnboardingRolePicker',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskOutput',
  'TaskStop',
  'TaskUpdate',
  'TodoWrite',
  'WebFetch',
  'WebSearch',
  'Workflow',
].sort();

function currentSdkToolInterfaces(): string[] {
  const dtsPath = path.join(
    import.meta.dir,
    '..',
    '..',
    'node_modules',
    '@anthropic-ai',
    'claude-agent-sdk',
    'sdk-tools.d.ts',
  );
  const src = fs.readFileSync(dtsPath, 'utf8');
  const names = [...src.matchAll(/^export interface (\w+)Input\b/gm)].map((m) => m[1]);
  return [...new Set(names)].sort();
}

describe('Agent SDK builtin tool surface', () => {
  it('has no new or removed builtin tool schemas since this snapshot was taken', () => {
    expect(currentSdkToolInterfaces()).toEqual(KNOWN_SDK_TOOL_INTERFACES);
  });
});
