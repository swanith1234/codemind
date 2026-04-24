import * as fs from 'fs';
import * as path from 'path';
import { ScanResult, SupportedExtension } from '../types';

const SUPPORTED_EXTENSIONS: Set<SupportedExtension> = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
]);

const IGNORED_DIRECTORIES: Set<string> = new Set([
  // Package managers & dependencies
  'node_modules',
  // Build outputs
  'dist',
  'build',
  'out',
  '.next',
  '.nuxt',
  'storybook-static',
  '.turbo',
  // Caches
  '.cache',
  '.parcel-cache',
  '.eslintcache',
  // Version control
  '.git',
  // Test coverage
  'coverage',
  // Python environments
  '__pycache__',
  'venv',
  '.venv',
  'env',
  // Mobile / native targets
  'android',
  'ios',
  '.expo',
  // Temp / misc
  'tmp',
  'temp',
  '.idea',
  '.vscode',
]);

/**
 * If the target directory has a `src/` subdirectory, scope the scan to that
 * subfolder only — this avoids config-root scripts, generated files, etc.
 *
 * @param targetDir - The root directory provided by the user.
 * @returns The src/ subdirectory if it exists, otherwise targetDir unchanged.
 */
function resolveSourceRoot(targetDir: string): string {
  const srcSubdir = path.join(targetDir, 'src');
  if (fs.existsSync(srcSubdir) && fs.statSync(srcSubdir).isDirectory()) {
    console.log(`   🎯 src/ subdirectory detected — scoping scan to: ${srcSubdir}`);
    return srcSubdir;
  }
  return targetDir;
}

/**
 * Recursively scans a directory and returns all supported source file paths.
 * Automatically scopes to a src/ subfolder when present.
 *
 * @param targetDir - The root directory to scan.
 * @returns A ScanResult containing all discovered file paths and count.
 */
export function scanDirectory(targetDir: string): ScanResult {
  const absoluteTarget = path.resolve(targetDir);

  if (!fs.existsSync(absoluteTarget)) {
    throw new Error(`Target directory does not exist: ${absoluteTarget}`);
  }

  const stat = fs.statSync(absoluteTarget);
  if (!stat.isDirectory()) {
    throw new Error(`Target path is not a directory: ${absoluteTarget}`);
  }

  // Scope to src/ if present
  const scanRoot = resolveSourceRoot(absoluteTarget);

  const collectedPaths: string[] = [];
  walkDirectory(scanRoot, collectedPaths);

  return {
    files: collectedPaths,
    totalCount: collectedPaths.length,
  };
}

/**
 * Internal recursive walker. Modifies `collectedPaths` in place.
 */
function walkDirectory(currentDir: string, collectedPaths: string[]): void {
  let entries: fs.Dirent[];

  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch (err) {
    console.warn(`[Scanner] Cannot read directory: ${currentDir}`, err);
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);

    if (entry.isDirectory()) {
      if (IGNORED_DIRECTORIES.has(entry.name)) {
        continue;
      }
      walkDirectory(fullPath, collectedPaths);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name) as SupportedExtension;
      if (SUPPORTED_EXTENSIONS.has(ext)) {
        collectedPaths.push(fullPath);
      }
    }
  }
}

/**
 * Determines the language label for a file based on its extension.
 */
export function getLanguageFromPath(filePath: string): string {
  const ext = path.extname(filePath);
  const languageMap: Record<string, string> = {
    '.ts': 'TypeScript',
    '.tsx': 'TypeScript (JSX)',
    '.js': 'JavaScript',
    '.jsx': 'JavaScript (JSX)',
  };
  return languageMap[ext] ?? 'Unknown';
}
