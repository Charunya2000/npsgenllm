import { createHash } from 'node:crypto';

const mockClient = {
  connect: jest.fn(),
  exists: jest.fn(),
  mkdir: jest.fn(),
  put: jest.fn(),
  rename: jest.fn(),
  end: jest.fn(),
};
const mockConstructor = jest.fn(() => mockClient);

jest.mock('ssh2-sftp-client', () => ({
  __esModule: true,
  default: function MockSftpClient(...args) {
    return mockConstructor(...args);
  },
}));

const {
  currentMonthFolderName,
  deliver834ToJ834Folder,
  fingerprintsEqual,
  toHexFingerprint,
} = require('../rcnoaSftpService.js');

const digest = createHash('sha256').update('host-key').digest();
const hexFingerprint = digest.toString('hex');
const base64Fingerprint = digest.toString('base64').replace(/=+$/, '');

const originalEnvironment = process.env;

describe('rcnoaSftpService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    process.env = {
      ...originalEnvironment,
      RCNOA_REMOTE_SERVER: 'sftp.example.test',
      RCNOA_USERNAME: 'sftp-user',
      RCNOA_SFTP_PRIVATE_KEY: '-----BEGIN KEY-----\\nPRIVATE-MATERIAL\\n-----END KEY-----',
      RCNOA_SFTP_HOST_KEY_SHA256: hexFingerprint,
      RCNOA_REMOTE_FOLDER: '/PSHB',
      RCNOA_REMOTE_J834_FOLDER: '/J834',
    };
    delete process.env.RCNOA_PASSWORD;
    delete process.env.RCNOA_SFTP_PRIVATE_KEY_PASSPHRASE;
    delete process.env.RCNOA_SFTP_DEBUG;
    mockClient.connect.mockResolvedValue(undefined);
    mockClient.end.mockResolvedValue(undefined);
    mockClient.put.mockResolvedValue(undefined);
    mockClient.rename.mockResolvedValue(undefined);
    mockClient.mkdir.mockResolvedValue(undefined);
  });

  afterEach(() => {
    process.env = originalEnvironment;
    jest.restoreAllMocks();
  });

  describe('host fingerprints', () => {
    test('normalizes hex, Base64 and SHA256-prefixed fingerprints', () => {
      expect(toHexFingerprint(hexFingerprint.toUpperCase())).toBe(hexFingerprint);
      expect(toHexFingerprint(base64Fingerprint)).toBe(hexFingerprint);
      expect(toHexFingerprint(`SHA256:${base64Fingerprint}`)).toBe(hexFingerprint);
      expect(toHexFingerprint('not-a-fingerprint')).toBeNull();
    });

    test('compares fingerprints across formats', () => {
      expect(fingerprintsEqual(hexFingerprint, `SHA256:${base64Fingerprint}`)).toBe(true);
      expect(fingerprintsEqual(hexFingerprint, createHash('sha256').update('other').digest('hex'))).toBe(false);
      expect(fingerprintsEqual(hexFingerprint, 'garbage')).toBe(false);
    });
  });

  test('names the month folder by business-time-zone month', () => {
    expect(currentMonthFolderName(new Date('2026-12-01T03:00:00Z'))).toBe('202611');
    expect(currentMonthFolderName(new Date('2026-12-01T09:00:00Z'))).toBe('202612');
  });

  describe('deliver834ToJ834Folder', () => {
    const when = new Date('2026-11-19T18:00:00Z');

    test('creates the month folder under base/J834 and stores the file under its uploaded name', async () => {
      const existing = { '/PSHB/J834': 'd' };
      mockClient.exists.mockImplementation(async (remote) => existing[remote] || false);

      const result = await deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when);

      expect(result).toEqual({ delivered: true, monthFolder: '202611', remoteFolder: '/PSHB/J834/202611' });
      expect(mockClient.exists).not.toHaveBeenCalledWith('/J834');
      expect(mockClient.mkdir).toHaveBeenCalledWith('/PSHB/J834/202611');
      expect(mockClient.put).toHaveBeenCalledWith(Buffer.from('ISA'), '/PSHB/J834/202611/.834_file.x12.uploading');
      expect(mockClient.rename).toHaveBeenCalledWith(
        '/PSHB/J834/202611/.834_file.x12.uploading',
        '/PSHB/J834/202611/834_file.x12',
      );
      expect(mockClient.end).toHaveBeenCalledTimes(1);
    });

    test('does not create the month folder when it already exists', async () => {
      const existing = { '/PSHB/J834': 'd', '/PSHB/J834/202611': 'd' };
      mockClient.exists.mockImplementation(async (remote) => existing[remote] || false);

      await deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when);

      expect(mockClient.mkdir).not.toHaveBeenCalled();
      expect(mockClient.rename).toHaveBeenCalledWith(
        '/PSHB/J834/202611/.834_file.x12.uploading',
        '/PSHB/J834/202611/834_file.x12',
      );
    });

    test('uses public-key authentication with host pinning and no password', async () => {
      mockClient.exists.mockImplementation(async (remote) => (remote === '/PSHB/J834' ? 'd' : false));

      await deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when);

      const config = mockClient.connect.mock.calls[0][0];
      expect(config).toMatchObject({
        host: 'sftp.example.test',
        port: 22,
        username: 'sftp-user',
        readyTimeout: 30000,
        retries: 0,
        hostHash: 'sha256',
      });
      expect(config.privateKey).toBe('-----BEGIN KEY-----\nPRIVATE-MATERIAL\n-----END KEY-----');
      expect(config).not.toHaveProperty('password');
      expect(config).not.toHaveProperty('passphrase');
      expect(config.hostVerifier(hexFingerprint)).toBe(true);
      expect(config.hostVerifier('0'.repeat(64))).toBe(false);

      const logged = [...console.log.mock.calls, ...console.error.mock.calls].flat().join('\n');
      expect(logged).toContain('rcnoaSftpConnectAttempt');
      expect(logged).not.toContain('PRIVATE-MATERIAL');
    });

    test('does not overwrite an existing file', async () => {
      mockClient.exists.mockImplementation(async (remote) => (remote === '/PSHB/J834/202611/834_file.x12' ? '-' : 'd'));

      await expect(deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('already exists');
      expect(mockClient.put).not.toHaveBeenCalled();
      expect(mockClient.end).toHaveBeenCalledTimes(1);
    });

    test('fails when the J834 folder is missing on the server', async () => {
      mockClient.exists.mockResolvedValue(false);

      await expect(deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('J834 folder does not exist');
      expect(mockClient.mkdir).not.toHaveBeenCalled();
    });

    test('retries transient failures up to three attempts', async () => {
      mockClient.connect.mockRejectedValue(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }));

      await expect(deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('ECONNRESET');
      expect(mockConstructor).toHaveBeenCalledTimes(3);
      expect(mockClient.end).toHaveBeenCalledTimes(3);
    });

    test('does not retry non-transient failures and redacts SSNs from the error', async () => {
      mockClient.connect.mockRejectedValue(new Error('All configured authentication methods failed 123456789'));

      await expect(deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('All configured authentication methods failed [REDACTED]');
      expect(mockConstructor).toHaveBeenCalledTimes(1);
      expect(mockClient.end).toHaveBeenCalledTimes(1);
    });

    test('requires the private key and never connects without it', async () => {
      delete process.env.RCNOA_SFTP_PRIVATE_KEY;

      await expect(deliver834ToJ834Folder('834_file.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('RCNOA_SFTP_PRIVATE_KEY is required');
      expect(mockClient.connect).not.toHaveBeenCalled();
    });

    test('rejects file names with path segments', async () => {
      await expect(deliver834ToJ834Folder('../evil.x12', Buffer.from('ISA'), 30, when))
        .rejects.toThrow('File name');
      expect(mockConstructor).not.toHaveBeenCalled();
    });
  });
});
