/**
 * Shared TypeScript types for the Code-Mind engine.
 */

export interface ParsedFunction {
  name: string;
  parameters: ParsedParameter[];
  returnType: string | null;
  body: string;
  startLine: number;
  endLine: number;
  type: 'function' | 'arrow' | 'class_method' | 'function_expression';
}

export interface ParsedParameter {
  name: string;
  type: string | null;
}

export interface ParsedImport {
  importedName: string;
  alias: string | null;
  source: string;
}

export interface ParsedExport {
  exportName: string;
}

export interface ParsedFile {
  path: string;
  language: string;
  functions: ParsedFunction[];
  imports: ParsedImport[];
  exports: ParsedExport[];
}

export interface ScanResult {
  files: string[];
  totalCount: number;
}

export interface IngestionResult {
  fileId: string;
  filePath: string;
  functionsIngested: number;
  importsIngested: number;
  exportsIngested: number;
}

export type SupportedExtension = '.ts' | '.tsx' | '.js' | '.jsx';
