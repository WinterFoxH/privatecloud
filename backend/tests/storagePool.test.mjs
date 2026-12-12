import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  DEFAULT_MERGERFS_OPTIONS,
  buildMergerfsArgs,
  parseProcMounts,
  findMergerfsMount,
  readStatfs,
  getActiveStorageRoot,
  syncMergerfsMount,
  getPoolStatus,
} = require('../src/storagePool');

describe('storagePool — MergerFS helpers & fallback', () => {
  it('SP-01 buildMergerfsArgs builds valid mount args, deduplicates branches and rejects empty list', () => {
    const res = buildMergerfsArgs(
      ['/data/disks/disk-a', '/data/disks/disk-b', '/data/disks/disk-a'],
      '/data/pool',
    );

    expect(res.command).toBe('mergerfs');
    expect(res.args).toEqual([
      '-o',
      DEFAULT_MERGERFS_OPTIONS,
      '/data/disks/disk-a:/data/disks/disk-b',
      '/data/pool',
    ]);
    expect(res.branches).toEqual(['/data/disks/disk-a', '/data/disks/disk-b']);
    expect(res.mountPoint).toBe('/data/pool');

    expect(() => buildMergerfsArgs([], '/data/pool')).toThrow(/Brak aktywnych gałęzi/);
    expect(() => buildMergerfsArgs(['/data/disks/a'], '')).toThrow(/punkt montowania/);
  });

  it('SP-02 parseProcMounts and findMergerfsMount detect live fuse.mergerfs entries', () => {
    const sampleProcMounts = [
      'overlay / overlay rw,relatime 0 0',
      'tmpfs /tmp tmpfs rw,nosuid,nodev 0 0',
      '/data/disks/disk-ssd:/data/disks/disk-hdd /data/pool fuse.mergerfs rw,relatime,user_id=0,group_id=0,allow_other 0 0',
      'devtmpfs /dev devtmpfs rw 0 0',
    ].join('\n');

    const parsed = parseProcMounts(sampleProcMounts);
    expect(parsed).toHaveLength(4);
    expect(parsed[2]).toMatchObject({
      source: '/data/disks/disk-ssd:/data/disks/disk-hdd',
      mountPoint: '/data/pool',
      fsType: 'fuse.mergerfs',
    });

    const found = findMergerfsMount(parsed, '/data/pool');
    expect(found).not.toBeNull();
    expect(found.fsType).toBe('fuse.mergerfs');
    expect(found.branches).toEqual(['/data/disks/disk-ssd', '/data/disks/disk-hdd']);

    expect(findMergerfsMount(parsed, '/data/other')).toBeNull();
  });

  it('SP-03 getActiveStorageRoot uses MERGERFS_MOUNT when mounted and falls back to STORAGE_ROOT otherwise', () => {
    const tmpFallback = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-pool-fallback-'));
    try {
      const mountedProc = '/data/disks/a:/data/disks/b /data/pool fuse.mergerfs rw,allow_other 0 0\n';
      const emptyProc = 'overlay / overlay rw 0 0\n';

      // Disabled -> always fallback
      expect(
        getActiveStorageRoot({
          env: { MERGERFS_ENABLED: 'false', STORAGE_ROOT: tmpFallback, MERGERFS_MOUNT: '/data/pool' },
          readFileSync: () => mountedProc,
        }),
      ).toBe(path.resolve(tmpFallback));

      // Enabled & mounted -> MERGERFS_MOUNT
      expect(
        getActiveStorageRoot({
          env: { MERGERFS_ENABLED: 'true', STORAGE_ROOT: tmpFallback, MERGERFS_MOUNT: '/data/pool' },
          readFileSync: () => mountedProc,
        }),
      ).toBe('/data/pool');

      // Enabled & NOT mounted -> safe fallback
      expect(
        getActiveStorageRoot({
          env: { MERGERFS_ENABLED: 'true', STORAGE_ROOT: tmpFallback, MERGERFS_MOUNT: '/data/pool' },
          readFileSync: () => emptyProc,
        }),
      ).toBe(path.resolve(tmpFallback));
    } finally {
      fs.rmSync(tmpFallback, { recursive: true, force: true });
    }
  });

  it('SP-04 readStatfs computes real byte and GB metrics (both injected and real filesystem)', () => {
    const mocked = readStatfs('/data/pool', {
      statfsSync: () => ({
        bsize: 4096,
        blocks: 1_000_000,
        bfree: 400_000,
        bavail: 350_000,
      }),
    });

    expect(mocked).toMatchObject({
      totalBytes: 4_096_000_000,
      freeBytes: 1_638_400_000,
      availableBytes: 1_433_600_000,
      usedBytes: 2_457_600_000,
      totalGb: 4.1,
      usedGb: 2.46,
      freeGb: 1.64,
      availableGb: 1.43,
    });

    // Real filesystem statfsSync on os.tmpdir()
    const real = readStatfs(os.tmpdir());
    expect(real).not.toBeNull();
    expect(real.totalBytes).toBeGreaterThan(0);
    expect(real.usedBytes).toBeGreaterThanOrEqual(0);
    expect(real.freeBytes).toBeGreaterThanOrEqual(0);

    // Non-existent path returns null safely
    expect(readStatfs('/path/that/does/not/exist/ever-12345')).toBeNull();
  });

  it('SP-05 syncMergerfsMount falls back gracefully when mergerfs binary fails and getPoolStatus reflects mode', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-pool-sync-'));
    try {
      const env = {
        MERGERFS_ENABLED: 'true',
        STORAGE_ROOT: tmpDir,
        MERGERFS_MOUNT: path.join(tmpDir, 'pool'),
      };

      const failResult = syncMergerfsMount([path.join(tmpDir, 'b1'), path.join(tmpDir, 'b2')], {
        env,
        silent: true,
        readFileSync: () => 'overlay / overlay rw 0 0\n',
        execFileSync: () => {
          const err = new Error('spawnSync mergerfs ENOENT');
          err.code = 'ENOENT';
          throw err;
        },
      });

      expect(failResult.mode).toBe('simulated');
      expect(failResult.mounted).toBe(false);
      expect(failResult.error).toMatch(/ENOENT/);

      const status = getPoolStatus([path.join(tmpDir, 'b1')], {
        env,
        readFileSync: () => 'overlay / overlay rw 0 0\n',
      });
      expect(status.mode).toBe('simulated');
      expect(status.mounted).toBe(false);
      expect(status.activeStorageRoot).toBe(path.resolve(tmpDir));
      expect(status.statfs).not.toBeNull();
      expect(status.statfs.totalBytes).toBeGreaterThan(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
