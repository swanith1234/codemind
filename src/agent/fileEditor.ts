import * as fs from 'fs';
import * as path from 'path';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface ApplyFixResult {
  /** Absolute path of the file that was modified */
  filePath: string;
  /** 1-based start line that was replaced (from the Prisma Function record) */
  startLine: number;
  /** 1-based end line that was replaced (from the Prisma Function record) */
  endLine: number;
  /** Number of lines in the replacement block */
  insertedLineCount: number;
  /** Number of original lines that were removed */
  removedLineCount: number;
}

// ─── Core Function ────────────────────────────────────────────────────────────

/**
 * Slices the old function out of a source file and injects the LLM-generated
 * replacement using the 1-based line numbers stored in the Prisma Function record.
 *
 * Safety guarantees:
 *  - Validates that startLine and endLine are within the file's bounds before edit.
 *  - Writes to a temp file first, then renames atomically to avoid corruption on crash.
 *  - Never mutates the original file on validation failure.
 *
 * @param filePath  - Absolute path to the TypeScript source file to edit
 * @param startLine - 1-based start line of the function (from Prisma Function.startLine)
 * @param endLine   - 1-based end line of the function   (from Prisma Function.endLine)
 * @param newCode   - Corrected function code produced by the LLM
 * @returns         - Metadata about the edit that was applied
 */
export function applyFixToFile(
  filePath: string,
  startLine: number,
  endLine: number,
  newCode: string
): ApplyFixResult {
  // ── 1. Read the file into a line array ───────────────────────────────────
  if (!fs.existsSync(filePath)) {
    throw new Error(`[fileEditor] File not found: ${filePath}`);
  }

  const raw = fs.readFileSync(filePath, 'utf-8');
  // Preserve the original line-ending style
  const lineEnding = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);

  // ── 2. Validate bounds ───────────────────────────────────────────────────
  const totalLines = lines.length;

  if (startLine < 1 || endLine < 1) {
    throw new Error(
      `[fileEditor] startLine (${startLine}) and endLine (${endLine}) must be ≥ 1.`
    );
  }
  if (startLine > endLine) {
    throw new Error(
      `[fileEditor] startLine (${startLine}) must not exceed endLine (${endLine}).`
    );
  }
  if (endLine > totalLines) {
    throw new Error(
      `[fileEditor] endLine (${endLine}) exceeds total lines in file (${totalLines}). ` +
        `The AST database may be stale — re-ingest the file and try again.`
    );
  }

  // ── 3. Convert 1-based DB lines → 0-based array indices ─────────────────
  const startIdx = startLine - 1; // inclusive
  const endIdx   = endLine;       // exclusive (splice end)

  const removedLineCount = endIdx - startIdx;

  // ── 4. Normalise the replacement code ────────────────────────────────────
  // Split on any line ending so we handle LLM output that mixes \r\n / \n
  const newLines = newCode.split(/\r?\n/);

  // Detect the indentation level of the first non-blank line in the original
  // block and apply it to the replacement if the LLM dropped it.
  const originalFirstNonBlank = lines
    .slice(startIdx, endIdx)
    .find((l) => l.trim().length > 0) ?? '';
  const originalIndent = originalFirstNonBlank.match(/^(\s*)/)?.[1] ?? '';

  const newFirstNonBlank = newLines.find((l) => l.trim().length > 0) ?? '';
  const newIndent = newFirstNonBlank.match(/^(\s*)/)?.[1] ?? '';

  // Only re-indent if the LLM completely dropped indentation
  const indentedNewLines =
    originalIndent.length > 0 && newIndent.length === 0
      ? newLines.map((l) => (l.trim().length > 0 ? originalIndent + l : l))
      : newLines;

  // ── 5. Splice the array ──────────────────────────────────────────────────
  lines.splice(startIdx, removedLineCount, ...indentedNewLines);

  // ── 6. Write atomically via a temp file ──────────────────────────────────
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.code-mind.tmp.${path.basename(filePath)}`);

  try {
    fs.writeFileSync(tmpPath, lines.join(lineEnding), 'utf-8');
    fs.renameSync(tmpPath, filePath); // atomic on POSIX; near-atomic on Windows
  } catch (err) {
    // Clean up temp file if rename failed
    if (fs.existsSync(tmpPath)) {
      try { fs.unlinkSync(tmpPath); } catch { /* best-effort */ }
    }
    throw err;
  }

  return {
    filePath,
    startLine,
    endLine,
    insertedLineCount: indentedNewLines.length,
    removedLineCount,
  };
}
