import { Project } from 'ts-morph';
import prisma from '../db/client';
import { ParsedFile } from '../types';

/**
 * Ingest all functions discovered in a parsed file into the database.
 *
 * Uses a composite upsert strategy keyed on (name, fileId, startLine) so that
 * re-runs are idempotent — existing records are updated, new ones are created.
 *
 * @param fileId - The database ID of the parent File record.
 * @param parsed - The ParsedFile result from the AST parser.
 * @param _project - Reserved for future cross-file resolution (Phase 3).
 * @returns The count of functions ingested.
 */
export async function ingestFunctions(
  fileId: string,
  parsed: ParsedFile,
  _project: Project
): Promise<number> {
  if (parsed.functions.length === 0) {
    return 0;
  }

  // Delete stale function records for this file before re-inserting.
  // This handles the case where a function was renamed or removed.
  // We identify "stale" by checking names no longer present in the parse result.
  const existingFunctions = await prisma.function.findMany({
    where: { fileId },
    select: { id: true, name: true, startLine: true },
  });

  const parsedKeys = new Set(
    parsed.functions.map((f) => `${f.name}:${f.startLine}`)
  );

  const staleIds = existingFunctions
    .filter((ef) => !parsedKeys.has(`${ef.name}:${ef.startLine}`))
    .map((ef) => ef.id);

  if (staleIds.length > 0) {
    // Remove outgoing calls from stale functions first (FK constraint)
    await prisma.call.deleteMany({ where: { fromId: { in: staleIds } } });
    await prisma.function.deleteMany({ where: { id: { in: staleIds } } });
  }

  // Build a map of (name:startLine) -> existing record ID for upsert
  const existing = await prisma.function.findMany({
    where: { fileId },
    select: { id: true, name: true, startLine: true },
  });
  const existingMap = new Map(
    existing.map((f) => [`${f.name}:${f.startLine}`, f.id])
  );

  let count = 0;

  for (const fn of parsed.functions) {
    const key = `${fn.name}:${fn.startLine}`;
    const existingId = existingMap.get(key);

    if (existingId) {
      // Update the existing record
      await prisma.function.update({
        where: { id: existingId },
        data: {
          endLine: fn.endLine,
          type: fn.type,
        },
      });
    } else {
      // Create a new record
      await prisma.function.create({
        data: {
          name: fn.name,
          fileId,
          startLine: fn.startLine,
          endLine: fn.endLine,
          type: fn.type,
        },
      });
    }

    count++;
  }

  return count;
}
