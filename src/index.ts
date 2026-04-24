#!/usr/bin/env ts-node
/**
 * Code-Mind Orchestrator
 *
 * Entry point for the ingestion pipeline. Accepts a target directory as a
 * CLI argument, scans it for supported source files, and ingests every file
 * into the local SQLite database via Prisma.
 *
 * Usage:
 *   npx ts-node src/index.ts <target-directory>
 *   npm run ingest -- <target-directory>
 */

import * as path from 'path';
import { createProject } from './parser';
import { scanDirectory } from './scanner';
import { ingestFile } from './ingestion/fileIngestor';
import prisma from './db/client';
import { dbCache } from './db/cache';
import { ingestDependencies } from './ingestion/dependencyIngestor';
import { ingestCallGraph } from './ingestion/callGraphIngestor';

// ─── Partial Ingestion Pipeline ──────────────────────────────────────────────

export async function ingestPartial(targetDir: string, filesToIngest: string[]): Promise<void> {
  console.log('\n┌─────────────────────────────────────────┐');
  console.log('│   Code-Mind Partial Ingestion Engine    │');
  console.log('└─────────────────────────────────────────┘\n');
  console.log(`📂 Target directory: ${targetDir}`);
  console.log(`🔍 Files changed: ${filesToIngest.length}\n`);

  if (filesToIngest.length === 0) return;

  const project = createProject();
  project.addSourceFilesAtPaths(filesToIngest);
  console.log('   ✅ AST engine ready\n');

  console.log('💾 Phase 1 — Ingesting files and functions...');
  for (const filePath of filesToIngest) {
    try {
      await ingestFile(filePath, project);
      console.log(`   ✅ ${path.relative(targetDir, filePath)}`);
    } catch (err) {
      console.error(`   ❌ ${path.relative(targetDir, filePath)} - ${(err as Error).message}`);
    }
  }

  console.log('\n🧠 Phase 2 — Building DB Cache...');
  await dbCache.buildCache();

  console.log('\n🔗 Phase 3 — Ingesting Call Graph & Dependencies...');
  for (const filePath of filesToIngest) {
    try {
      await ingestDependencies(filePath, project);
      await ingestCallGraph(filePath, project);
      console.log(`   🔗 ${path.relative(targetDir, filePath)} linked`);
    } catch (err) {
      console.error(`   ❌ ${path.relative(targetDir, filePath)} - ${(err as Error).message}`);
    }
  }
  console.log('\n✨ Partial Ingestion Complete.\n');
}

// ─── Main Ingestion Pipeline (Full Sweep) ────────────────────────────────────

async function main(targetDir: string): Promise<void> {
  console.log('\n┌─────────────────────────────────────────┐');
  console.log('│         Code-Mind Ingestion Engine       │');
  console.log('└─────────────────────────────────────────┘\n');
  console.log(`📂 Target directory: ${targetDir}\n`);

  // Step 1: Scan
  console.log('🔍 Phase 1 — Scanning for source files...');
  const scan = scanDirectory(targetDir);
  console.log(`   ✅ Found ${scan.totalCount} file(s)\n`);

  if (scan.totalCount === 0) {
    console.log('Nothing to ingest. Exiting.');
    return;
  }

  // Step 2: Create shared ts-morph project
  console.log('🧠 Phase 2 — Initializing AST engine (ts-morph)...');
  const project = createProject();
  project.addSourceFilesAtPaths(scan.files);
  console.log('   ✅ AST engine ready\n');

  // Step 3: Pass 1 — Ingest Files and Functions
  console.log('💾 Phase 3 — (Pass 1) Ingesting files and functions...');
  console.log('─'.repeat(60));

  let successCount = 0;
  let errorCount = 0;
  const errors: Array<{ file: string; error: string }> = [];

  for (let i = 0; i < scan.files.length; i++) {
    const filePath = scan.files[i];
    const relPath = path.relative(targetDir, filePath);
    const progress = `[${String(i + 1).padStart(scan.files.length.toString().length)}/${scan.totalCount}]`;

    try {
      const file = await ingestFile(filePath, project);
      console.log(`   ${progress} ✅ ${relPath}  (id: ${file.id.slice(0, 8)}…)`);
      successCount++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`   ${progress} ❌ ${relPath}`);
      console.error(`          └─ ${message}`);
      errors.push({ file: relPath, error: message });
      errorCount++;
    }
  }

  // Step 4: Build In-Memory Cache
  console.log('\n🧠 Phase 4 — Building DB Cache for resolution...');
  await dbCache.buildCache();

  // Step 5: Pass 2 — Dependencies & Call Graph
  console.log('\n🔗 Phase 5 — (Pass 2) Ingesting Imports, Exports & Call Graph...');
  console.log('─'.repeat(60));

  for (let i = 0; i < scan.files.length; i++) {
    const filePath = scan.files[i];
    const relPath = path.relative(targetDir, filePath);
    const progress = `[${String(i + 1).padStart(scan.files.length.toString().length)}/${scan.totalCount}]`;

    try {
      await ingestDependencies(filePath, project);
      await ingestCallGraph(filePath, project);
      console.log(`   ${progress} 🔗 ${relPath} pass 2 complete`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`   ${progress} ❌ ${relPath} pass 2 failed`);
      console.error(`          └─ ${message}`);
    }
  }

  // Step 6: Summary
  console.log('─'.repeat(60));
  console.log('\n📊 Ingestion Summary:');
  console.log(`   Total files scanned : ${scan.totalCount}`);
  console.log(`   Successfully ingested (Pass 1): ${successCount}`);
  if (errorCount > 0) {
    console.log(`   Failed (Pass 1)               : ${errorCount}`);
    console.log('\n⚠️  Failed files:');
    errors.forEach(({ file, error }) => {
      console.log(`   • ${file}`);
      console.log(`     ${error}`);
    });
  }

  // Step 7: Print DB stats
  const [fileCount, functionCount, importCount, exportCount, callCount] = await Promise.all([
    prisma.file.count(),
    prisma.function.count(),
    prisma.import.count(),
    prisma.export.count(),
    prisma.call.count(),
  ]);

  console.log('\n🗄️  Database state:');
  console.log(`   Files     : ${fileCount}`);
  console.log(`   Functions : ${functionCount}`);
  console.log(`   Imports   : ${importCount}`);
  console.log(`   Exports   : ${exportCount}`);
  console.log(`   Calls     : ${callCount}`);
  console.log('\n✨ Done.\n');
}

// ─── CLI Argument Parsing ────────────────────────────────────────────────────

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error(
      '\n[Code-Mind] Error: No target directory provided.\n' +
        'Usage: npx ts-node src/index.ts <target-directory>\n'
    );
    process.exit(1);
  }

  const targetDir = path.resolve(args[0]);

  main(targetDir)
    .catch((err) => {
      console.error('\n[Code-Mind] Fatal error:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
