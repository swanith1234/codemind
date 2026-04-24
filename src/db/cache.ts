import prisma from './client';

export class DatabaseCache {
  private fileIdByPath: Map<string, string> = new Map();
  // Map of filePath -> (Map of functionName -> functionId)
  private functionsByFile: Map<string, Map<string, string>> = new Map();

  async buildCache() {
    console.log('📦 Building in-memory database cache...');
    
    // 1. Fetch all files
    const files = await prisma.file.findMany();
    for (const file of files) {
      this.fileIdByPath.set(file.path, file.id);
      this.functionsByFile.set(file.path, new Map());
    }

    // 2. Fetch all functions with their file paths
    const functions = await prisma.function.findMany({
      select: {
        id: true,
        name: true,
        file: {
          select: {
            path: true
          }
        }
      }
    });

    for (const fn of functions) {
      const filePath = fn.file.path;
      const fileMap = this.functionsByFile.get(filePath);
      if (fileMap) {
        fileMap.set(fn.name, fn.id);
      }
    }

    console.log(`   ✅ Cache loaded: ${this.fileIdByPath.size} files, ${functions.length} functions.`);
  }

  getFileId(filePath: string): string | undefined {
    return this.fileIdByPath.get(filePath);
  }

  getFunctionId(filePath: string, functionName: string): string | undefined {
    const fileMap = this.functionsByFile.get(filePath);
    if (!fileMap) return undefined;
    return fileMap.get(functionName);
  }
}

export const dbCache = new DatabaseCache();
