import {
  Project,
  SourceFile,
  Node,
  SyntaxKind,
  ExportedDeclarations,
} from 'ts-morph';
import { ParsedFile, ParsedFunction, ParsedImport, ParsedExport, ParsedParameter } from '../types';

/**
 * Creates and configures a ts-morph Project for static analysis.
 * Resolution is set to lax so we can analyze arbitrary codebases
 * without requiring their tsconfig.json.
 */
export function createProject(): Project {
  return new Project({
    compilerOptions: {
      allowJs: true,
      checkJs: false,
      strict: false,
      skipLibCheck: true,
      esModuleInterop: true,
      jsx: 2, // React
    },
    skipAddingFilesFromTsConfig: true,
    skipFileDependencyResolution: true,
  });
}

/**
 * Parses a single source file and extracts its structural representation.
 *
 * @param filePath - Absolute path to the source file.
 * @param project - An existing ts-morph Project instance to add the file to.
 * @returns A ParsedFile structure with functions, imports, and exports.
 */
export function parseFile(filePath: string, project: Project): ParsedFile {
  // Add the source file if it hasn't been added yet
  let sourceFile: SourceFile;
  const existing = project.getSourceFile(filePath);
  if (existing) {
    sourceFile = existing;
  } else {
    sourceFile = project.addSourceFileAtPath(filePath);
  }

  return {
    path: filePath,
    language: detectLanguage(filePath),
    functions: extractFunctions(sourceFile),
    imports: extractImports(sourceFile),
    exports: extractExports(sourceFile),
  };
}

// ──────────────────────────────────────────────
// FUNCTION EXTRACTION
// ──────────────────────────────────────────────

function extractFunctions(sourceFile: SourceFile): ParsedFunction[] {
  const results: ParsedFunction[] = [];

  // Helper to extract parameters
  const getParams = (fn: any): ParsedParameter[] => {
    return fn.getParameters().map((p: any) => ({
      name: p.getName(),
      type: p.getTypeNode()?.getText() ?? null,
    }));
  };

  // 1. Function Declarations
  sourceFile.getDescendantsOfKind(SyntaxKind.FunctionDeclaration).forEach((fn) => {
    const name = fn.getName() || `anonymous_line_${fn.getStartLineNumber()}`;
    results.push({
      name,
      parameters: getParams(fn),
      returnType: fn.getReturnTypeNode()?.getText() ?? null,
      body: fn.getBody()?.getText() ?? '',
      startLine: fn.getStartLineNumber(),
      endLine: fn.getEndLineNumber(),
      type: 'function',
    });
  });

  // 2. Arrow Functions
  sourceFile.getDescendantsOfKind(SyntaxKind.ArrowFunction).forEach((arrow) => {
    // Try to find the variable name it is assigned to, or fallback
    let name = `anonymous_line_${arrow.getStartLineNumber()}`;
    const parent = arrow.getParent();
    if (Node.isVariableDeclaration(parent)) {
      name = parent.getName();
    } else if (Node.isPropertyAssignment(parent)) {
      name = parent.getName();
    } else if (Node.isPropertyDeclaration(parent)) {
      name = parent.getName();
    }

    results.push({
      name,
      parameters: getParams(arrow),
      returnType: arrow.getReturnTypeNode()?.getText() ?? null,
      body: arrow.getBody().getText(),
      startLine: arrow.getStartLineNumber(),
      endLine: arrow.getEndLineNumber(),
      type: 'arrow',
    });
  });

  // 3. Function Expressions
  sourceFile.getDescendantsOfKind(SyntaxKind.FunctionExpression).forEach((fnExpr) => {
    let name = fnExpr.getName() || `anonymous_line_${fnExpr.getStartLineNumber()}`;
    const parent = fnExpr.getParent();
    if (!fnExpr.getName()) {
      if (Node.isVariableDeclaration(parent)) {
        name = parent.getName();
      } else if (Node.isPropertyAssignment(parent)) {
        name = parent.getName();
      }
    }

    results.push({
      name,
      parameters: getParams(fnExpr),
      returnType: fnExpr.getReturnTypeNode()?.getText() ?? null,
      body: fnExpr.getBody()?.getText() ?? '',
      startLine: fnExpr.getStartLineNumber(),
      endLine: fnExpr.getEndLineNumber(),
      type: 'function_expression',
    });
  });

  // 4. Method Declarations
  sourceFile.getDescendantsOfKind(SyntaxKind.MethodDeclaration).forEach((method) => {
    let parentName = '<unknown>';
    const parent = method.getParent();
    if (Node.isClassDeclaration(parent)) {
      parentName = parent.getName() ?? '<anonymous_class>';
    } else if (Node.isObjectLiteralExpression(parent)) {
      parentName = '<object>';
    }

    const name = `${parentName}.${method.getName()}`;
    results.push({
      name,
      parameters: getParams(method),
      returnType: method.getReturnTypeNode()?.getText() ?? null,
      body: method.getBody()?.getText() ?? '',
      startLine: method.getStartLineNumber(),
      endLine: method.getEndLineNumber(),
      type: 'class_method',
    });
  });

  return results;
}

// ──────────────────────────────────────────────
// IMPORTS EXTRACTION
// ──────────────────────────────────────────────

function extractImports(sourceFile: SourceFile): ParsedImport[] {
  const results: ParsedImport[] = [];

  sourceFile.getImportDeclarations().forEach((imp) => {
    const source = imp.getModuleSpecifierValue();

    // Default import: import React from 'react'
    const defaultImport = imp.getDefaultImport();
    if (defaultImport) {
      results.push({
        importedName: 'default',
        alias: defaultImport.getText(),
        source,
      });
    }

    // Named imports: import { A, B as C } from './module'
    imp.getNamedImports().forEach((named) => {
      results.push({
        importedName: named.getName(),
        alias: named.getAliasNode()?.getText() ?? null,
        source,
      });
    });

    // Namespace import: import * as Foo from './module'
    const namespaceImport = imp.getNamespaceImport();
    if (namespaceImport) {
      results.push({
        importedName: '*',
        alias: namespaceImport.getText(),
        source,
      });
    }
  });

  return results;
}

// ──────────────────────────────────────────────
// EXPORTS EXTRACTION
// ──────────────────────────────────────────────

function extractExports(sourceFile: SourceFile): ParsedExport[] {
  const results: ParsedExport[] = [];
  const seen = new Set<string>();

  const addExport = (name: string) => {
    if (!seen.has(name)) {
      seen.add(name);
      results.push({ exportName: name });
    }
  };

  // Named exports via getExportedDeclarations()
  const exportedDeclarations: ReadonlyMap<string, ExportedDeclarations[]> =
    sourceFile.getExportedDeclarations();

  exportedDeclarations.forEach((_decls, name) => {
    addExport(name);
  });

  // Re-exports: export { A, B } from './module'
  sourceFile.getExportDeclarations().forEach((exp) => {
    exp.getNamedExports().forEach((named) => {
      addExport(named.getName());
    });
  });

  // export * from
  sourceFile
    .getDescendantsOfKind(SyntaxKind.ExportDeclaration)
    .forEach((decl) => {
      const namespaceEx = decl.getNamespaceExport();
      if (namespaceEx) {
        addExport(`* as ${namespaceEx.getName()}`);
      }
    });

  return results;
}

// ──────────────────────────────────────────────
// HELPERS
// ──────────────────────────────────────────────

function detectLanguage(filePath: string): string {
  if (filePath.endsWith('.tsx')) return 'TypeScript (JSX)';
  if (filePath.endsWith('.ts')) return 'TypeScript';
  if (filePath.endsWith('.jsx')) return 'JavaScript (JSX)';
  return 'JavaScript';
}
