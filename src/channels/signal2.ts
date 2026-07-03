/**
 * Secondary Signal account (Ember) — registered as channel type 'signal2'.
 * Reads SIGNAL_ACCOUNT_2 / SIGNAL_TCP_PORT_2 from .env.
 *
 * This is a local customization file — it is not part of the upstream
 * channels branch and will not be overwritten by /add-signal upgrades.
 */
import { homedir } from 'node:os';
import { join } from 'node:path';

import { registerChannelAdapter } from './channel-registry.js';
import { createSignalAdapter } from './signal.js';
import { readEnvFile } from '../env.js';

const DEFAULT_TCP_HOST = '127.0.0.1';

registerChannelAdapter('signal2', {
  factory: () => {
    const envVars = readEnvFile([
      'SIGNAL_ACCOUNT_2',
      'SIGNAL_TCP_HOST',
      'SIGNAL_TCP_PORT_2',
      'SIGNAL_CLI_PATH',
      'SIGNAL_MANAGE_DAEMON_2',
      'SIGNAL_DATA_DIR',
    ]);

    const account = process.env.SIGNAL_ACCOUNT_2 || envVars.SIGNAL_ACCOUNT_2 || '';
    if (!account) return null;

    const cliPath = process.env.SIGNAL_CLI_PATH || envVars.SIGNAL_CLI_PATH || 'signal-cli';
    const tcpHost = process.env.SIGNAL_TCP_HOST || envVars.SIGNAL_TCP_HOST || DEFAULT_TCP_HOST;
    const tcpPort = parseInt(process.env.SIGNAL_TCP_PORT_2 || envVars.SIGNAL_TCP_PORT_2 || '7584', 10);
    const manageDaemon = (process.env.SIGNAL_MANAGE_DAEMON_2 || envVars.SIGNAL_MANAGE_DAEMON_2 || 'false') === 'true';
    const signalDataDir =
      process.env.SIGNAL_DATA_DIR || envVars.SIGNAL_DATA_DIR || join(homedir(), '.local', 'share', 'signal-cli');

    const adapter = createSignalAdapter({ cliPath, account, tcpHost, tcpPort, manageDaemon, signalDataDir });
    (adapter as any).channelType = 'signal2';
    return adapter;
  },
});
