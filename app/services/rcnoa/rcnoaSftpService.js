import { timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import SftpClient from 'ssh2-sftp-client';
import { RCNOA_DEFAULTS, sanitizeFileName } from './rcnoaCore.js';
import { RCNOA_TIMEOUT_DEFAULTS } from './rcnoaBusinessConfigurationService.js';

const MAX_ATTEMPTS = 3;
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const SHA256_BASE64 = /^[A-Za-z0-9+/]{43}=?$/;

function logSftp(name, detail, isError = false) {
  const log = isError ? console.error : console.log;
  log(JSON.stringify({ kpmsg: { id: 'AI_PORTAL_NOTEBOOK', name, detail } }));
}

function safeErrorMessage(error) {
  return String(error?.message || 'SFTP operation failed')
    .replace(/\b\d{9}\b/g, '[REDACTED]')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 500);
}

function requiredEnvironment(name) {
  const value = String(process.env[name] || '').trim();
  // Aliases copied from an absent KPConfig property end up as the text "undefined".
  if (!value || value === 'undefined') throw new Error(`${name} is required`);
  return value;
}

// Accepts a SHA-256 fingerprint as 64 hex characters or unpadded Base64 (OpenSSH
// style, optionally prefixed with `SHA256:`) and returns lowercase hex, or null.
export function toHexFingerprint(value) {
  const text = String(value || '').trim().replace(/^SHA256:/i, '');
  if (SHA256_HEX.test(text)) return text.toLowerCase();
  if (SHA256_BASE64.test(text)) return Buffer.from(text, 'base64').toString('hex');
  return null;
}

export function fingerprintsEqual(actual, expected) {
  const actualHex = toHexFingerprint(actual);
  const expectedHex = toHexFingerprint(expected);
  if (!actualHex || !expectedHex) return false;
  return timingSafeEqual(Buffer.from(actualHex), Buffer.from(expectedHex));
}

// Current month as YYYYMM in the RCNOA business time zone.
export function currentMonthFolderName(date = new Date()) {
  const values = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: RCNOA_DEFAULTS.timeZone,
      year: 'numeric',
      month: '2-digit',
    }).formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return `${values.year}${values.month}`;
}

function remotePath(...parts) {
  return path.posix.join(...parts.map((part) => String(part || '').replace(/\\/g, '/')));
}

function connectionConfig(operationName, connectionTimeoutSeconds, attempt = 1) {
  const expectedFingerprint = toHexFingerprint(requiredEnvironment('RCNOA_SFTP_HOST_KEY_SHA256'));
  if (!expectedFingerprint) {
    throw new Error('RCNOA_SFTP_HOST_KEY_SHA256 must be a SHA-256 fingerprint (64 hex characters or Base64)');
  }
  const host = requiredEnvironment('RCNOA_REMOTE_SERVER');
  const port = Number(process.env.RCNOA_REMOTE_PORT || 22);
  const username = requiredEnvironment('RCNOA_USERNAME');
  // KPConfig may deliver the PEM with escaped line breaks.
  const privateKey = requiredEnvironment('RCNOA_SFTP_PRIVATE_KEY').replace(/\\n/g, '\n');
  const passphrase = String(process.env.RCNOA_SFTP_PRIVATE_KEY_PASSPHRASE || '').trim();
  const debugEnabled = String(process.env.RCNOA_SFTP_DEBUG || '').toLowerCase() === 'true';

  logSftp('rcnoaSftpConnectAttempt', {
    operation: operationName,
    attempt,
    host,
    port,
    authentication: 'publickey',
    readyTimeoutSeconds: Number(connectionTimeoutSeconds),
  });

  return {
    host,
    port,
    username,
    privateKey,
    ...(passphrase ? { passphrase } : {}),
    readyTimeout: Number(connectionTimeoutSeconds) * 1000,
    retries: 0,
    hostHash: 'sha256',
    hostVerifier: (hashedKey) => fingerprintsEqual(hashedKey, expectedFingerprint),
    ...(debugEnabled
      ? { debug: (message) => logSftp('rcnoaSftpDebug', { operation: operationName, message: safeErrorMessage({ message }) }) }
      : {}),
  };
}

function isTransient(error) {
  const code = String(error?.code || '').toUpperCase();
  return ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EPIPE'].includes(code)
    || /timed? out|connection (?:lost|closed|reset)/i.test(String(error?.message || ''));
}

async function withSftp(operationName, connectionTimeoutSeconds, operation) {
  for (let attempt = 1; ; attempt += 1) {
    const client = new SftpClient(`rcnoa-${operationName}`);
    try {
      await client.connect(connectionConfig(operationName, connectionTimeoutSeconds, attempt));
      return await operation(client);
    } catch (error) {
      const transient = isTransient(error);
      const willRetry = transient && attempt < MAX_ATTEMPTS;
      const errorSummary = safeErrorMessage(error);
      logSftp('rcnoaSftpOperationFailed', {
        operation: operationName,
        attempt,
        transient,
        willRetry,
        errorCode: error?.code || null,
        error: errorSummary,
      }, true);
      if (!willRetry) {
        const sanitized = new Error(errorSummary);
        if (error?.code) sanitized.code = error.code;
        throw sanitized;
      }
    } finally {
      try {
        await client.end();
      } catch {
        // Connection may already be closed after a transport failure.
      }
    }
  }
}

export async function receiveNextRcnoFile(
  connectionTimeoutSeconds = RCNOA_TIMEOUT_DEFAULTS.sftpConnectionTimeoutSeconds,
) {
  const folder = requiredEnvironment('RCNOA_REMOTE_FOLDER');
  const patternText = process.env.RCNOA_INBOUND_FILE_PATTERN || RCNOA_DEFAULTS.inboundFilePattern;
  let pattern;
  try {
    pattern = new RegExp(patternText);
  } catch {
    throw new Error('RCNOA_INBOUND_FILE_PATTERN must be a valid regular expression');
  }

  return withSftp('receive', connectionTimeoutSeconds, async (client) => {
    const files = (await client.list(folder))
      .filter((entry) => entry.type === '-' && pattern.test(entry.name))
      .sort((left, right) => left.modifyTime - right.modifyTime || left.name.localeCompare(right.name));
    if (!files.length) return null;
    const selected = files[0];
    const content = await client.get(remotePath(folder, selected.name));
    return { fileName: selected.name, content: Buffer.from(content) };
  });
}

// Copies an 834 to <RCNOA_REMOTE_FOLDER>/<RCNOA_REMOTE_J834_FOLDER>/<YYYYMM>/<fileName>
// on RCNOA_REMOTE_SERVER, creating the month folder only when it is not already
// present. The file keeps the name it was uploaded with and an existing file of
// the same name is never overwritten.
export async function deliver834ToJ834Folder(
  fileName,
  content,
  connectionTimeoutSeconds = RCNOA_TIMEOUT_DEFAULTS.sftpConnectionTimeoutSeconds,
  date = new Date(),
) {
  const safeName = sanitizeFileName(fileName);
  const baseFolder = requiredEnvironment('RCNOA_REMOTE_FOLDER');
  // The J834 folder is relative to the base folder, even when configured with a leading slash.
  const j834Folder = remotePath(baseFolder, requiredEnvironment('RCNOA_REMOTE_J834_FOLDER'));
  const monthFolder = currentMonthFolderName(date);
  const targetFolder = remotePath(j834Folder, monthFolder);
  const finalPath = remotePath(targetFolder, safeName);
  const temporaryPath = remotePath(targetFolder, `.${safeName}.uploading`);

  return withSftp('deliver-834', connectionTimeoutSeconds, async (client) => {
    if (await client.exists(j834Folder) !== 'd') {
      throw new Error('The configured J834 folder does not exist on the remote server');
    }
    if (!await client.exists(targetFolder)) {
      try {
        await client.mkdir(targetFolder);
      } catch (error) {
        // Another transfer may have created the month folder first.
        if (await client.exists(targetFolder) !== 'd') throw error;
      }
    }
    if (await client.exists(finalPath)) {
      throw new Error(`${safeName} already exists in the ${monthFolder} folder on the remote server`);
    }
    await client.put(Buffer.isBuffer(content) ? content : Buffer.from(content), temporaryPath);
    await client.rename(temporaryPath, finalPath);
    return { delivered: true, monthFolder, remoteFolder: targetFolder };
  });
}

export async function archiveRcnoaInput(
  fileName,
  connectionTimeoutSeconds = RCNOA_TIMEOUT_DEFAULTS.sftpConnectionTimeoutSeconds,
) {
  const folder = requiredEnvironment('RCNOA_REMOTE_FOLDER');
  const archiveFolder = process.env.RCNOA_REMOTE_ARCHIVE_FOLDER || remotePath(folder, 'archive');
  return withSftp('archive', connectionTimeoutSeconds, async (client) => {
    if (!await client.exists(archiveFolder)) await client.mkdir(archiveFolder, true);
    await client.rename(remotePath(folder, fileName), remotePath(archiveFolder, fileName));
    return { archived: true };
  });
}