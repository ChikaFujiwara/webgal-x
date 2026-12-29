/**
 * Large media asset directory index cache (mtime-based).
 * Validates asset existence & exact case sensitivity without pulling media files into Vite bundling.
 */
import fs from 'node:fs';
import path from 'node:path';

export const ASSET_SUBDIRS = [
  'background',
  'figure',
  'bgm',
  'vocal',
  'video',
  'se',
  'scene',
  'animation',
] as const;

export type AssetDirCategory = (typeof ASSET_SUBDIRS)[number];

interface ICachedDirEntry {
  mtimeMs: number;
  files: string[];
}

interface ISerializedAssetIndexCache {
  version: number;
  gameDir: string;
  dirs: Record<string, ICachedDirEntry>;
}

const CACHE_VERSION = 1;

export type AssetLookupResult =
  | { status: 'ok'; canonicalPath: string }
  | { status: 'case-mismatch'; actualPath: string }
  | { status: 'missing' };

export class AssetIndexCache {
  private readonly exactFiles = new Set<string>();
  private readonly lowerToExact = new Map<string, string>();
  private readonly dirFiles = new Map<string, string[]>();
  public readonly cacheHitDirs: string[] = [];
  public readonly scannedDirs: string[] = [];

  public constructor(
    public readonly gameDir: string,
    private readonly cacheFilePath?: string,
  ) {}

  private normalizeRel(relPath: string): string {
    return relPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^game\//, '');
  }

  private walkDirRecursive(baseDir: string, currentDir: string, out: string[]): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name === '.gitkeep') continue;
      const full = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        this.walkDirRecursive(baseDir, full, out);
      } else if (entry.isFile()) {
        const rel = path.relative(baseDir, full).replace(/\\/g, '/');
        out.push(rel);
      }
    }
  }

  private computeDirMaxMtime(dirPath: string): number {
    let maxMtime = 0;
    try {
      const stat = fs.statSync(dirPath);
      maxMtime = stat.mtimeMs;
      const entries = fs.readdirSync(dirPath, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          const sub = this.computeDirMaxMtime(path.join(dirPath, entry.name));
          if (sub > maxMtime) maxMtime = sub;
        }
      }
    } catch {
      return -1;
    }
    return maxMtime;
  }

  public load(): void {
    let prevCache: ISerializedAssetIndexCache | null = null;
    if (this.cacheFilePath && fs.existsSync(this.cacheFilePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.cacheFilePath, 'utf-8')) as ISerializedAssetIndexCache;
        if (raw.version === CACHE_VERSION && path.resolve(raw.gameDir) === path.resolve(this.gameDir)) {
          prevCache = raw;
        }
      } catch {
        prevCache = null;
      }
    }

    const nextDirs: Record<string, ICachedDirEntry> = {};

    for (const category of ASSET_SUBDIRS) {
      const catDir = path.join(this.gameDir, category);
      const mtimeMs = this.computeDirMaxMtime(catDir);
      if (mtimeMs < 0) {
        this.dirFiles.set(category, []);
        continue;
      }

      const cached = prevCache?.dirs[category];
      let files: string[];
      if (cached && cached.mtimeMs === mtimeMs) {
        files = cached.files;
        this.cacheHitDirs.push(category);
      } else {
        files = [];
        this.walkDirRecursive(catDir, catDir, files);
        this.scannedDirs.push(category);
      }

      nextDirs[category] = { mtimeMs, files };
      this.dirFiles.set(category, files);
      for (const f of files) {
        const fullRel = `${category}/${f}`;
        this.exactFiles.add(fullRel);
        this.lowerToExact.set(fullRel.toLowerCase(), fullRel);
      }
    }

    if (this.cacheFilePath && this.scannedDirs.length > 0) {
      try {
        fs.mkdirSync(path.dirname(this.cacheFilePath), { recursive: true });
        const payload: ISerializedAssetIndexCache = {
          version: CACHE_VERSION,
          gameDir: path.resolve(this.gameDir),
          dirs: nextDirs,
        };
        fs.writeFileSync(this.cacheFilePath, JSON.stringify(payload), 'utf-8');
      } catch {
        // Non-fatal if cache cannot be written (read-only env)
      }
    }
  }

  public lookup(urlOrRelPath: string): AssetLookupResult {
    const rel = this.normalizeRel(urlOrRelPath);
    if (this.exactFiles.has(rel)) {
      return { status: 'ok', canonicalPath: rel };
    }
    const actual = this.lowerToExact.get(rel.toLowerCase());
    if (actual) {
      return { status: 'case-mismatch', actualPath: actual };
    }
    return { status: 'missing' };
  }

  /** Expand simple glob patterns (`bg_*.webp`, `ch1/*`) for `; @assets:` contracts. */
  public matchGlob(pattern: string): string[] {
    const norm = this.normalizeRel(pattern);
    const escaped = norm.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    const re = new RegExp(`^${escaped}$`);
    const matches: string[] = [];
    for (const file of this.exactFiles) {
      if (re.test(file)) {
        matches.push(file);
      } else if (!norm.includes('/')) {
        const base = path.posix.basename(file);
        if (re.test(base)) {
          matches.push(file);
        }
      }
    }
    return matches;
  }

  public listAllMediaFiles(): string[] {
    const out: string[] = [];
    for (const cat of ['background', 'figure', 'bgm', 'vocal', 'video', 'se'] as const) {
      for (const f of this.dirFiles.get(cat) ?? []) {
        out.push(`${cat}/${f}`);
      }
    }
    return out;
  }
}
