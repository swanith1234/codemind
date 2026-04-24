import prisma from '../db/client';

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * A minimal view of a resolved function pulled from the AST graph.
 */
export interface FunctionGraphNode {
  id: string;
  name: string;
  filePath: string;
  startLine: number;
  endLine: number;
  type: string | null;
}

/**
 * The full execution context for a given function name.
 * Returned by buildExecutionGraph and injected into the LLM prompt.
 */
export interface ExecutionGraph {
  /** The primary function being investigated */
  target: FunctionGraphNode;
  /** Functions that call the target */
  callers: FunctionGraphNode[];
  /** Functions that the target itself calls */
  callees: Array<{ name: string; resolved: boolean; filePath?: string }>;
  /** Imports declared in the source file of the target function */
  fileImports: Array<{ importedName: string; source: string; alias: string | null }>;
  /** Formatted, human-readable string for injection into an LLM prompt */
  formattedSummary: string;
}

// ─── Core Function ────────────────────────────────────────────────────────────

/**
 * Executes a deep Prisma query for the named function and assembles
 * the complete execution graph — callers, callees, and imports — into
 * a structured representation ready for LLM consumption.
 *
 * @param functionName - Exact name of the function as stored in the DB
 * @throws If no matching function is found in the AST database
 */
export async function buildExecutionGraph(functionName: string): Promise<ExecutionGraph> {
  // ── 1. Query the Function with all related data ──────────────────────────
  const fn = await prisma.function.findFirst({
    where: { name: functionName },
    include: {
      // Parent file for path and imports
      file: {
        include: {
          imports: true,
        },
      },
      // Functions that call THIS function (incomingCalls → from side)
      incomingCalls: {
        include: {
          from: {
            include: { file: true },
          },
        },
      },
      // Functions that THIS function calls (outgoingCalls → to side)
      outgoingCalls: {
        include: {
          to: {
            include: { file: true },
          },
        },
      },
    },
  });

  if (!fn) {
    throw new Error(
      `[Code-Mind] buildExecutionGraph: No function named "${functionName}" found in the AST database. ` +
        `Ensure the codebase has been ingested before running the agent.`
    );
  }

  // ── 2. Shape the target node ─────────────────────────────────────────────
  const target: FunctionGraphNode = {
    id: fn.id,
    name: fn.name,
    filePath: fn.file.path,
    startLine: fn.startLine,
    endLine: fn.endLine,
    type: fn.type,
  };

  // ── 3. Shape callers ─────────────────────────────────────────────────────
  const callers: FunctionGraphNode[] = fn.incomingCalls
    .filter((call) => call.from != null)
    .map((call) => ({
      id: call.from.id,
      name: call.from.name,
      filePath: call.from.file.path,
      startLine: call.from.startLine,
      endLine: call.from.endLine,
      type: call.from.type,
    }));

  // Deduplicate by id (a caller may appear via multiple call sites)
  const seenCallerIds = new Set<string>();
  const uniqueCallers = callers.filter((c) => {
    if (seenCallerIds.has(c.id)) return false;
    seenCallerIds.add(c.id);
    return true;
  });

  // ── 4. Shape callees ─────────────────────────────────────────────────────
  const callees: ExecutionGraph['callees'] = fn.outgoingCalls.map((call) => {
    if (call.to) {
      return {
        name: call.to.name,
        resolved: true,
        filePath: call.to.file.path,
      };
    }
    // Unresolved external/dynamic call — we still have the textual name
    return {
      name: call.toName ?? '<unknown>',
      resolved: false,
    };
  });

  // Deduplicate by name
  const seenCalleeNames = new Set<string>();
  const uniqueCallees = callees.filter((c) => {
    if (seenCalleeNames.has(c.name)) return false;
    seenCalleeNames.add(c.name);
    return true;
  });

  // ── 5. Shape file imports ─────────────────────────────────────────────────
  const fileImports = fn.file.imports.map((imp) => ({
    importedName: imp.importedName,
    source: imp.source,
    alias: imp.alias,
  }));

  // ── 6. Build the formatted summary string ────────────────────────────────
  const formattedSummary = buildFormattedSummary(
    target,
    uniqueCallers,
    uniqueCallees,
    fileImports
  );

  return {
    target,
    callers: uniqueCallers,
    callees: uniqueCallees,
    fileImports,
    formattedSummary,
  };
}

// ─── Formatter ───────────────────────────────────────────────────────────────

function buildFormattedSummary(
  target: FunctionGraphNode,
  callers: FunctionGraphNode[],
  callees: ExecutionGraph['callees'],
  imports: ExecutionGraph['fileImports']
): string {
  const lines: string[] = [];

  // Header
  lines.push('══════════════════════════════════════════════════════════');
  lines.push('  CODE-MIND  —  ARCHITECTURE CONTEXT REPORT');
  lines.push('══════════════════════════════════════════════════════════');

  // Target function
  lines.push('');
  lines.push('▶ TARGET FUNCTION');
  lines.push(`  Name      : ${target.name}`);
  lines.push(`  Type      : ${target.type ?? 'function'}`);
  lines.push(`  File      : ${target.filePath}`);
  lines.push(`  Location  : Lines ${target.startLine}–${target.endLine}`);

  // Callers (who triggers this function)
  lines.push('');
  lines.push('▶ CALLED BY (Callers)');
  if (callers.length === 0) {
    lines.push('  — No resolved callers found. This may be an entry point or externally invoked.');
  } else {
    callers.forEach((c, i) => {
      lines.push(`  ${i + 1}. ${c.name}`);
      lines.push(`     File : ${c.filePath}`);
      lines.push(`     Lines: ${c.startLine}–${c.endLine}`);
    });
  }

  // Callees (what this function triggers)
  lines.push('');
  lines.push('▶ CALLS (Callees — functions invoked by the target)');
  if (callees.length === 0) {
    lines.push('  — No outgoing calls detected.');
  } else {
    callees.forEach((c, i) => {
      const resolvedTag = c.resolved ? `[resolved → ${c.filePath}]` : '[unresolved / external]';
      lines.push(`  ${i + 1}. ${c.name}  ${resolvedTag}`);
    });
  }

  // File-level imports
  lines.push('');
  lines.push('▶ FILE IMPORTS (from the target function\'s module)');
  if (imports.length === 0) {
    lines.push('  — No imports recorded for this file.');
  } else {
    imports.forEach((imp) => {
      const alias = imp.alias ? ` as ${imp.alias}` : '';
      lines.push(`  • ${imp.importedName}${alias}  ←  "${imp.source}"`);
    });
  }

  lines.push('');
  lines.push('══════════════════════════════════════════════════════════');

  return lines.join('\n');
}
