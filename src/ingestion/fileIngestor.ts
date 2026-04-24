import { Project } from 'ts-morph';
import { File as PrismaFile } from '@prisma/client';
import prisma from '../db/client';
import { parseFile } from '../parser';
import { getLanguageFromPath } from '../scanner';
import { ingestFunctions } from './functionIngestor';

/**
 * Ingests a single source file into the database.
 *
 * - Upserts the File record by its absolute path.
 * - Delegates function extraction and insertion to functionIngestor.
 *
 * @param filePath - Absolute path to the source file.
 * @param project  - The shared ts-morph Project instance.
 * @returns The upserted Prisma File record.
 */
export async function ingestFile(
  filePath: string,
  project: Project
): Promise<PrismaFile> {
  const language = getLanguageFromPath(filePath);

  // Upsert the file record — idempotent on repeated runs
  const file = await prisma.file.upsert({
    where: { path: filePath },
    update: { language },
    create: {
      path: filePath,
      language,
    },
  });

  // Parse the AST for this file
  const parsed = parseFile(filePath, project);

  // Delegate function ingestion
  await ingestFunctions(file.id, parsed, project);

  return file;
}
