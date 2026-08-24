/**
 * Host-side conversation logging.
 *
 * Appends human-readable transcripts to groups/<folder>/conversations/YYYY-MM-DD.md
 * whenever a chat message is routed to or delivered from an agent group that has a
 * conversations/ directory. Works entirely at the host layer — no container involvement.
 *
 * Opt-in per agent group: the conversations/ directory must exist.
 * Create it to enable logging: mkdir groups/<folder>/conversations
 */
import fs from 'node:fs';
import path from 'node:path';
import { GROUPS_DIR } from './config.js';
import { getContainerConfig } from './db/container-configs.js';
import { log } from './log.js';

function conversationsDir(folder: string): string {
  return path.join(GROUPS_DIR, folder, 'conversations');
}

function dayFile(folder: string, date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return path.join(conversationsDir(folder), `${yyyy}-${mm}-${dd}.md`);
}

function formatTime(d: Date): string {
  let h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}

function ensureFileHeader(filePath: string, date: Date): void {
  if (fs.existsSync(filePath)) return;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const header = `# Session: ${months[date.getMonth()]} ${date.getDate()}, ${date.getFullYear()}\n\n`;
  fs.writeFileSync(filePath, header, 'utf8');
}

function appendLine(folder: string, line: string): void {
  const dir = conversationsDir(folder);
  if (!fs.existsSync(dir)) return;
  const now = new Date();
  const filePath = dayFile(folder, now);
  ensureFileHeader(filePath, now);
  fs.appendFileSync(filePath, line + '\n\n', 'utf8');
}

/**
 * Log an inbound chat message (user → agent).
 * Called from router.ts after writeSessionMessage for chat-kind messages.
 * Skips system messages and messages without text.
 */
export function logInboundMessage(agentGroupFolder: string, content: string, timestamp: string): void {
  try {
    if (!fs.existsSync(conversationsDir(agentGroupFolder))) return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(content) as Record<string, unknown>;
    } catch {
      return;
    }

    const text = parsed.text as string | undefined;
    if (!text) return;
    if (parsed.sender === 'system') return;

    const ts = new Date(timestamp);
    const time = formatTime(isNaN(ts.getTime()) ? new Date() : ts);
    const speaker = (parsed.senderName as string | undefined) ?? 'User';

    appendLine(agentGroupFolder, `**${speaker} (${time}):** ${text}`);
  } catch (err) {
    log.warn('conversation-log: inbound append failed', { folder: agentGroupFolder, err });
  }
}

/**
 * Log an outbound chat message (agent → user).
 * Called from delivery.ts after successful delivery for chat-kind, non-agent messages.
 * Skips messages without text (reactions, file-only messages, etc.).
 */
export async function logOutboundMessage(
  agentGroupId: string,
  agentGroupFolder: string,
  agentGroupName: string,
  content: string,
  timestamp: string,
): Promise<void> {
  try {
    if (!fs.existsSync(conversationsDir(agentGroupFolder))) return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(content) as Record<string, unknown>;
    } catch {
      return;
    }

    const text = parsed.text as string | undefined;
    if (!text) return;

    const config = await getContainerConfig(agentGroupId);
    const speaker = config?.assistant_name ?? agentGroupName;

    const ts = new Date(timestamp);
    const time = formatTime(isNaN(ts.getTime()) ? new Date() : ts);

    appendLine(agentGroupFolder, `**${speaker} (${time}):** ${text}`);
  } catch (err) {
    log.warn('conversation-log: outbound append failed', { folder: agentGroupFolder, err });
  }
}
