/**
 * Code-Mind — ResolverAgent Integration Test
 *
 * Target  : validatePassword  (DreamPlanner/backend/src/utils/validators.ts, lines 6-8)
 * Mission : Inject a sentinel console.log at the top of the function body
 *           WITHOUT altering any existing logic — proves the AST Line-Slicer
 *           can perform surgical edits on a live production file.
 *
 * Run with:
 *   npx ts-node test-resolver.ts
 */

import * as dotenv from 'dotenv';
dotenv.config();

import { generateFix } from './src/agent/resolver';

async function main() {
  console.log('\n╔═══════════════════════════════════════════════════════╗');
  console.log('║    Code-Mind  —  AST Line-Slicer Integration Test     ║');
  console.log('╚═══════════════════════════════════════════════════════╝\n');

  const result = await generateFix({
    // ── Target ──────────────────────────────────────────────────────────
    targetFunctionName: 'validatePassword',

    // ── Instruction disguised as errorMessage ────────────────────────────
    // The LLM is told to treat this as a FEATURE REQUEST so it understands
    // it must NOT fix anything — just inject the sentinel line.
    errorMessage: [
      'FEATURE REQUEST: Do not alter any existing logic.',
      'Insert a new line at the very top of the function body containing exactly:',
      "  console.log('Code-Mind was here'); // Automated AST Line-Slicer Test",
      'Keep all surrounding code and brackets intact.',
      'The function must remain syntactically valid TypeScript after the edit.',
    ].join('\n'),

    // ── Payload context ──────────────────────────────────────────────────
    payloadContext: [
      'This is an automated integration test fired by the Code-Mind engine.',
      'File: DreamPlanner/backend/src/utils/validators.ts',
      'Function signature: export const validatePassword = (password: string): boolean =>',
      'Current body (1 line): return password.length >= 8;',
      'Expected body after edit (2 lines):',
      "  console.log('Code-Mind was here'); // Automated AST Line-Slicer Test",
      '  return password.length >= 8;',
    ].join('\n'),
  });

  console.log('\n┌─────────────────────────────────────────────────────────┐');
  console.log('│  AGENT RESULT                                           │');
  console.log('└─────────────────────────────────────────────────────────┘');
  console.log(result);
}

main().catch((err) => {
  console.error('\n[Code-Mind Test] Fatal error:', err);
  process.exit(1);
});
