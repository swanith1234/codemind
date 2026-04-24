import { Project } from 'ts-morph';
import prisma from '../db/client';
import { dbCache } from '../db/cache';

export async function ingestDependencies(filePath: string, project: Project) {
  const sourceFile = project.getSourceFile(filePath);
  if (!sourceFile) return;

  const fileId = dbCache.getFileId(filePath);
  if (!fileId) return;

  // Clear stale records before partial re-ingesting
  await prisma.import.deleteMany({ where: { fileId } });
  await prisma.export.deleteMany({ where: { fileId } });

  // 1. Ingest Imports
  const importDecls = sourceFile.getImportDeclarations();
  for (const imp of importDecls) {
    const source = imp.getModuleSpecifierValue();
    
    const defaultImport = imp.getDefaultImport();
    if (defaultImport) {
      await prisma.import.create({
        data: {
          fileId,
          importedName: 'default',
          alias: defaultImport.getText(),
          source
        }
      });
    }

    for (const named of imp.getNamedImports()) {
      await prisma.import.create({
        data: {
          fileId,
          importedName: named.getName(),
          alias: named.getAliasNode()?.getText() ?? null,
          source
        }
      });
    }

    const namespaceImport = imp.getNamespaceImport();
    if (namespaceImport) {
      await prisma.import.create({
        data: {
          fileId,
          importedName: '*',
          alias: namespaceImport.getText(),
          source
        }
      });
    }
  }

  // 2. Ingest Exports
  const seenExports = new Set<string>();
  const addExport = async (name: string) => {
    if (!seenExports.has(name)) {
      seenExports.add(name);
      await prisma.export.create({
        data: {
          fileId,
          exportName: name
        }
      });
    }
  };

  const exportedDeclarations = sourceFile.getExportedDeclarations();
  for (const [name] of exportedDeclarations) {
    await addExport(name);
  }

  for (const exp of sourceFile.getExportDeclarations()) {
    for (const named of exp.getNamedExports()) {
      await addExport(named.getName());
    }
  }
}
