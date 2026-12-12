/**
 * Zarządzanie pulą dyskową MergerFS + statystyki statfs + bezpieczny fallback katalogowy.
 *
 * Tryb 'mergerfs': gdy MERGERFS_ENABLED=true i punkt montowania MERGERFS_MOUNT
 * występuje jako żywy wpis `fuse.mergerfs` w /proc/mounts.
 * Tryb 'simulated': fallback na katalog STORAGE_ROOT (np. lokalne testy bez uprawnień FUSE).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DEFAULT_MERGERFS_OPTIONS = 'category.create=mfs,moveonenospc=true,use_ino,allow_other';

const state = {
  lastMountedBranches: [],
  lastError: null,
};

function isMergerfsEnabled(env = process.env) {
  const raw = String(env.MERGERFS_ENABLED || '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function getDisksRoot(env = process.env) {
  return path.resolve(env.DISKS_ROOT || path.join(__dirname, '../../storage/disks'));
}

function getFallbackStorageRoot(env = process.env) {
  return path.resolve(env.STORAGE_ROOT || path.join(__dirname, '../../storage/data'));
}

function getMergerfsMountPoint(env = process.env) {
  return path.resolve(env.MERGERFS_MOUNT || '/data/pool');
}

function getMergerfsOptions(env = process.env) {
  const custom = String(env.MERGERFS_OPTIONS || '').trim();
  return custom || DEFAULT_MERGERFS_OPTIONS;
}

function unescapeMountField(value) {
  return String(value || '')
    .replace(/\\040/g, ' ')
    .replace(/\\011/g, '\t')
    .replace(/\\012/g, '\n')
    .replace(/\\134/g, '\\');
}

/**
 * Parsuje zawartość /proc/mounts do listy obiektów { source, mountPoint, fsType, options }.
 */
function parseProcMounts(content) {
  if (!content || typeof content !== 'string') return [];

  const mounts = [];
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 4) continue;

    mounts.push({
      source: unescapeMountField(parts[0]),
      mountPoint: unescapeMountField(parts[1]),
      fsType: parts[2],
      options: parts[3].split(',').filter(Boolean),
    });
  }
  return mounts;
}

/**
 * Wyodrębnia ścieżki gałęzi z pola source wpisu mergerfs w /proc/mounts.
 */
function parseMountSourceBranches(source) {
  if (!source || typeof source !== 'string') return [];
  return source
    .split(':')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Wyszukuje aktywny wpis fuse.mergerfs dla podanego punktu montowania.
 */
function findMergerfsMount(mounts, mountPoint) {
  if (!Array.isArray(mounts) || !mountPoint) return null;
  const target = path.resolve(mountPoint);

  for (let i = mounts.length - 1; i >= 0; i -= 1) {
    const entry = mounts[i];
    if (!entry) continue;
    const isMergerfs = entry.fsType === 'fuse.mergerfs' || entry.fsType === 'mergerfs';
    if (isMergerfs && path.resolve(entry.mountPoint) === target) {
      return {
        ...entry,
        branches: parseMountSourceBranches(entry.source),
      };
    }
  }
  return null;
}

/**
 * Czyta aktualny stan montowania mergerfs z /proc/mounts (lub wstrzykniętego pliku).
 */
function readMergerfsMount(mountPoint = getMergerfsMountPoint(), options = {}) {
  const procMountsPath = options.procMountsPath || '/proc/mounts';
  const readFileFn = options.readFileSync || fs.readFileSync;
  try {
    const content = readFileFn(procMountsPath, 'utf8');
    const mounts = parseProcMounts(content);
    return findMergerfsMount(mounts, mountPoint);
  } catch {
    return null;
  }
}

/**
 * Buduje argumenty polecenia `mergerfs` łączącego aktywne gałęzie w mountPoint.
 */
function buildMergerfsArgs(branches, mountPoint, options = {}) {
  if (!Array.isArray(branches)) {
    throw new Error('Lista gałęzi MergerFS musi być tablicą');
  }

  const normalizedBranches = [];
  const seen = new Set();
  for (const branch of branches) {
    if (typeof branch !== 'string' || !branch.trim()) continue;
    const resolved = path.resolve(branch.trim());
    if (!seen.has(resolved)) {
      seen.add(resolved);
      normalizedBranches.push(resolved);
    }
  }

  if (normalizedBranches.length === 0) {
    throw new Error('Brak aktywnych gałęzi do zamontowania w MergerFS');
  }

  if (typeof mountPoint !== 'string' || !mountPoint.trim()) {
    throw new Error('Wymagany punkt montowania MergerFS');
  }

  const resolvedMount = path.resolve(mountPoint.trim());
  const mountOptions = options.mountOptions || getMergerfsOptions(options.env);

  return {
    command: 'mergerfs',
    args: ['-o', mountOptions, normalizedBranches.join(':'), resolvedMount],
    branches: normalizedBranches,
    mountPoint: resolvedMount,
    options: mountOptions,
  };
}

function bytesToGb(bytes) {
  return Math.round((Number(bytes) / 1e9) * 100) / 100;
}

/**
 * Odczytuje rzeczywiste statystyki systemu plików przez fs.statfsSync.
 */
function readStatfs(targetPath, options = {}) {
  if (!targetPath) return null;
  const statfsFn = options.statfsSync || fs.statfsSync;
  if (typeof statfsFn !== 'function') return null;

  try {
    const stat = statfsFn(targetPath);
    const bsize = Number(stat.bsize) || 0;
    const blocks = Number(stat.blocks) || 0;
    const bfree = Number(stat.bfree) || 0;
    const bavail = Number(stat.bavail) || 0;

    const totalBytes = Math.max(0, blocks * bsize);
    const freeBytes = Math.max(0, bfree * bsize);
    const availableBytes = Math.max(0, bavail * bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);

    return {
      path: path.resolve(targetPath),
      totalBytes,
      usedBytes,
      freeBytes,
      availableBytes,
      totalGb: bytesToGb(totalBytes),
      usedGb: bytesToGb(usedBytes),
      freeGb: bytesToGb(freeBytes),
      availableGb: bytesToGb(availableBytes),
    };
  } catch {
    return null;
  }
}

/**
 * Zwraca aktywny katalog zapisu plików użytkowników:
 * - MERGERFS_MOUNT, jeśli MERGERFS_ENABLED=true i fuse.mergerfs jest zamontowane,
 * - w przeciwnym razie STORAGE_ROOT (tryb katalogowy / fallback).
 */
function getActiveStorageRoot(options = {}) {
  const env = options.env || process.env;
  const fallbackRoot = getFallbackStorageRoot(env);

  if (isMergerfsEnabled(env)) {
    const mountPoint = getMergerfsMountPoint(env);
    const mounted = readMergerfsMount(mountPoint, options);
    if (mounted) {
      return mountPoint;
    }
  }

  if (!options.skipMkdir && !fs.existsSync(fallbackRoot)) {
    fs.mkdirSync(fallbackRoot, { recursive: true });
  }
  return fallbackRoot;
}

function tryUnmount(mountPoint, execFn = execFileSync) {
  const attempts = [
    ['fusermount3', ['-u', mountPoint]],
    ['fusermount', ['-u', mountPoint]],
    ['umount', [mountPoint]],
    ['umount', ['-l', mountPoint]],
  ];

  let lastErr = null;
  for (const [cmd, args] of attempts) {
    try {
      execFn(cmd, args, { stdio: 'pipe' });
      return { ok: true, command: cmd };
    } catch (err) {
      lastErr = err;
    }
  }
  return { ok: false, error: lastErr };
}

function unmountMergerfs(mountPoint = getMergerfsMountPoint(), options = {}) {
  const execFn = options.execFileSync || execFileSync;
  const current = readMergerfsMount(mountPoint, options);
  if (!current) {
    state.lastMountedBranches = [];
    return { unmounted: false, reason: 'not_mounted' };
  }

  const res = tryUnmount(path.resolve(mountPoint), execFn);
  if (!res.ok) {
    const msg = res.error?.stderr?.toString().trim() || res.error?.message || 'Nie udało się odmontować MergerFS';
    state.lastError = msg;
    return { unmounted: false, error: msg };
  }

  state.lastMountedBranches = [];
  return { unmounted: true, command: res.command };
}

function sameStringList(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Montuje lub przemontowuje pulę MergerFS na podstawie listy aktywnych katalogów gałęzi.
 * W razie braku uprawnień/binarki bezpiecznie przechodzi w tryb katalogowy (bez crashu).
 */
function syncMergerfsMount(branchPaths, options = {}) {
  const env = options.env || process.env;
  const execFn = options.execFileSync || execFileSync;
  const mountPoint = path.resolve(options.mountPoint || getMergerfsMountPoint(env));

  if (!isMergerfsEnabled(env)) {
    state.lastError = null;
    return {
      enabled: false,
      mode: 'simulated',
      mounted: false,
      mountPoint,
      branches: [],
      reason: 'disabled',
    };
  }

  const normalizedBranches = [];
  const seen = new Set();
  for (const branch of Array.isArray(branchPaths) ? branchPaths : []) {
    if (typeof branch !== 'string' || !branch.trim()) continue;
    const resolved = path.resolve(branch.trim());
    if (!seen.has(resolved)) {
      seen.add(resolved);
      normalizedBranches.push(resolved);
    }
  }

  const existingMount = readMergerfsMount(mountPoint, options);

  if (normalizedBranches.length === 0) {
    if (existingMount) {
      unmountMergerfs(mountPoint, options);
    }
    state.lastMountedBranches = [];
    state.lastError = null;
    return {
      enabled: true,
      mode: 'simulated',
      mounted: false,
      mountPoint,
      branches: [],
      reason: 'no_active_branches',
    };
  }

  // Jeśli jest już zamontowane z dokładnie tymi samymi gałęziami — pomiń remount
  if (existingMount && sameStringList(state.lastMountedBranches, normalizedBranches)) {
    state.lastError = null;
    return {
      enabled: true,
      mode: 'mergerfs',
      mounted: true,
      mountPoint,
      branches: normalizedBranches,
      reused: true,
    };
  }

  try {
    if (!options.skipMkdir) {
      fs.mkdirSync(mountPoint, { recursive: true });
      for (const branch of normalizedBranches) {
        fs.mkdirSync(branch, { recursive: true });
      }
    }

    if (existingMount) {
      const unmountRes = tryUnmount(mountPoint, execFn);
      if (!unmountRes.ok) {
        const msg = unmountRes.error?.stderr?.toString().trim() || unmountRes.error?.message || 'Błąd odmontowania przed remount';
        throw new Error(msg);
      }
    }

    const { command, args } = buildMergerfsArgs(normalizedBranches, mountPoint, {
      env,
      mountOptions: options.mountOptions,
    });
    execFn(command, args, { stdio: 'pipe' });

    const verified = readMergerfsMount(mountPoint, options);
    state.lastMountedBranches = normalizedBranches;
    state.lastError = null;

    return {
      enabled: true,
      mode: verified || options.skipVerify ? 'mergerfs' : 'simulated',
      mounted: Boolean(verified || options.skipVerify),
      mountPoint,
      branches: normalizedBranches,
    };
  } catch (err) {
    const stderr = err && err.stderr ? err.stderr.toString().trim() : '';
    const message = stderr || (err && err.message) || String(err);
    state.lastError = message;
    if (!options.silent) {
      console.warn(`[storagePool] MergerFS niedostępny (${message}) — fallback na tryb katalogowy (${getFallbackStorageRoot(env)})`);
    }
    return {
      enabled: true,
      mode: 'simulated',
      mounted: false,
      mountPoint,
      branches: normalizedBranches,
      error: message,
    };
  }
}

/**
 * Pobiera aktywne dyski z bazy SQLite i zwraca zweryfikowane ścieżki gałęzi pod DISKS_ROOT.
 */
function resolveActiveBranchesFromDb(db, env = process.env) {
  if (!db) return [];
  const disksRoot = getDisksRoot(env);
  try {
    const rows = db
      .prepare(`SELECT mount_path FROM disks WHERE status = 'active' ORDER BY added_at ASC`)
      .all();

    const branches = [];
    for (const row of rows) {
      if (!row || !row.mount_path) continue;
      const resolved = path.resolve(disksRoot, row.mount_path);
      if (resolved === disksRoot || resolved.startsWith(`${disksRoot}${path.sep}`)) {
        branches.push(resolved);
      }
    }
    return branches;
  } catch {
    return [];
  }
}

function syncPoolFromDb(db, options = {}) {
  const env = options.env || process.env;
  const branches = resolveActiveBranchesFromDb(db, env);
  return syncMergerfsMount(branches, options);
}

/**
 * Zwraca pełny status puli dyskowej (tryb, montowanie, gałęzie, realne statfs).
 */
function getPoolStatus(dbOrBranches = null, options = {}) {
  const env = options.env || process.env;
  const enabled = isMergerfsEnabled(env);
  const mergerfsMountPoint = getMergerfsMountPoint(env);
  const fallbackRoot = getFallbackStorageRoot(env);

  const liveMount = enabled ? readMergerfsMount(mergerfsMountPoint, options) : null;
  const mounted = Boolean(liveMount);
  const mode = mounted ? 'mergerfs' : 'simulated';
  const activeStorageRoot = mounted ? mergerfsMountPoint : fallbackRoot;

  let knownBranches = [];
  if (Array.isArray(dbOrBranches)) {
    knownBranches = dbOrBranches.map((b) => path.resolve(b));
  } else if (dbOrBranches && typeof dbOrBranches.prepare === 'function') {
    knownBranches = resolveActiveBranchesFromDb(dbOrBranches, env);
  } else if (state.lastMountedBranches.length > 0) {
    knownBranches = [...state.lastMountedBranches];
  }

  let branches = knownBranches;
  if (mounted) {
    const fromProc = liveMount.branches || [];
    const looksLikeFullPaths = fromProc.length > 0 && fromProc.every((b) => b.startsWith('/'));
    if (looksLikeFullPaths) {
      branches = fromProc;
    } else if (state.lastMountedBranches.length > 0) {
      branches = [...state.lastMountedBranches];
    } else if (knownBranches.length > 0) {
      branches = knownBranches;
    } else {
      branches = fromProc;
    }
  }

  const statfs = readStatfs(activeStorageRoot, options);

  return {
    enabled,
    mode,
    mounted,
    mountPoint: mounted ? mergerfsMountPoint : activeStorageRoot,
    configuredMountPoint: mergerfsMountPoint,
    activeStorageRoot,
    branches,
    statfs,
    lastError: mounted ? null : state.lastError,
  };
}

module.exports = {
  DEFAULT_MERGERFS_OPTIONS,
  isMergerfsEnabled,
  getDisksRoot,
  getFallbackStorageRoot,
  getMergerfsMountPoint,
  getMergerfsOptions,
  parseProcMounts,
  parseMountSourceBranches,
  findMergerfsMount,
  readMergerfsMount,
  buildMergerfsArgs,
  readStatfs,
  getActiveStorageRoot,
  unmountMergerfs,
  syncMergerfsMount,
  resolveActiveBranchesFromDb,
  syncPoolFromDb,
  getPoolStatus,
};
