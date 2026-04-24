import Groq from 'groq-sdk';
import { buildExecutionGraph } from './contextRetriever';
import { applyFixToFile } from './fileEditor';

// ─── Input Interface ──────────────────────────────────────────────────────────

/**
 * The structured bug report handed to the ResolverAgent.
 */
export interface BugReportInput {
  /**
   * Exact name of the function where the error occurred.
   * Must match the name stored in the AST database (Prisma Function.name).
   */
  targetFunctionName: string;

  /**
   * The stack trace or plain-English description of the failure.
   */
  errorMessage: string;

  /**
   * Optional: the cURL command or JSON payload that triggered the bug.
   * Helps the LLM understand the runtime context.
   */
  payloadContext?: string;
}

// ─── LLM Client (singleton) ───────────────────────────────────────────────────

/**
 * Returns a configured Groq client.
 * GROQ_API_KEY must be set in the environment / .env file.
 */
function getGroqClient(): Groq {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    throw new Error(
      '[Code-Mind] ResolverAgent: GROQ_API_KEY is not set. ' +
        'Add it to your .env file or environment before running the agent.'
    );
  }
  return new Groq({ apiKey });
}

// ─── Prompt Builder ───────────────────────────────────────────────────────────

/**
 * Assembles the structured system + user messages that will be sent to Groq.
 *
 * CRITICAL output contract: the model MUST wrap its corrected function in
 * <function_code>…</function_code> XML tags and output NOTHING else outside them.
 */
function buildPromptMessages(
  report: BugReportInput,
  architectureContext: string
): { systemPrompt: string; userPrompt: string } {

  // ── SYSTEM PROMPT ────────────────────────────────────────────────────────
  const systemPrompt = `You are Code-Mind, an elite AI software architect and debugging specialist with deep expertise in TypeScript, Node.js, and distributed systems.

Your task is to analyze a reported bug in a real production codebase and produce a precise, production-ready fix.

You will receive:
  1. The exact error message / stack trace.
  2. (Optionally) the runtime payload that triggered the failure.
  3. A detailed architecture context report auto-generated from the codebase's AST graph, including:
     • The target function's file location and line range.
     • Every function that calls the target  (callers).
     • Every function the target itself calls (callees).
     • All imports declared in the target function's module.

══════════════════════════════════════════════════
  STRICT OUTPUT FORMAT — FOLLOW EXACTLY
══════════════════════════════════════════════════
• You MUST wrap the entire corrected function in the following XML tags:
    <function_code>
    ...your corrected TypeScript function here...
    </function_code>

• Output NOTHING outside those two tags. No preamble, no explanation, no markdown fences, no "Here is the fix:" text — nothing.

• Inside the tags: output ONLY the TypeScript code for the complete, corrected function.

• You MAY add concise inline comments (// ...) inside the function body to explain non-obvious fixes, but no block prose.

• Preserve the original function signature (name, export modifiers, parameters, return type) unless the bug itself requires changing the signature.

• The fix must be production-ready: handle edge cases, be consistent with the imports shown, and avoid introducing regressions.
══════════════════════════════════════════════════`;

  // ── USER PROMPT ──────────────────────────────────────────────────────────
  const payloadSection = report.payloadContext
    ? `\n\n## TRIGGERING PAYLOAD\n${report.payloadContext.trim()}`
    : '';

  const userPrompt = `## BUG REPORT

### Target Function
\`${report.targetFunctionName}\`

### Error Message / Stack Trace
${report.errorMessage.trim()}
${payloadSection}

## ARCHITECTURE CONTEXT (Auto-generated from AST Graph)

${architectureContext}

---

Wrap your corrected \`${report.targetFunctionName}\` function in <function_code> tags now. Output nothing else.`;

  return { systemPrompt, userPrompt };
}

// ─── XML Tag Parser ───────────────────────────────────────────────────────────

/**
 * Extracts the code block between <function_code> and </function_code>.
 * Throws a descriptive error if the LLM failed to follow the output contract.
 */
function extractFunctionCode(rawResponse: string): string {
  const openTag  = '<function_code>';
  const closeTag = '</function_code>';

  const startIdx = rawResponse.indexOf(openTag);
  const endIdx   = rawResponse.indexOf(closeTag);

  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    throw new Error(
      '[Code-Mind] ResolverAgent: LLM did not follow the output contract.\n' +
        'Expected response wrapped in <function_code>…</function_code> tags.\n' +
        `Raw response preview:\n${rawResponse.slice(0, 400)}`
    );
  }

  return rawResponse
    .slice(startIdx + openTag.length, endIdx)
    .trim();
}

// ─── Main Agent Function ──────────────────────────────────────────────────────

/**
 * The primary entry point for the ResolverAgent.
 *
 * Full pipeline:
 *  1. Retrieve execution graph (filePath, startLine, endLine, context) from the AST DB.
 *  2. Build and send the structured Groq prompt.
 *  3. Parse the <function_code> XML block from the Groq response.
 *  4. Call applyFixToFile() to physically splice the corrected code into the source file.
 *  5. Return a human-readable success message.
 *
 * @param report - The structured bug report from the user
 * @param model  - Groq model ID (default: llama3-70b-8192, overridable via env)
 * @returns      - Success message with file path and affected line range
 */
export async function generateFix(
  report: BugReportInput,
  model?: string
): Promise<string> {
  const resolvedModel =
    model ?? process.env.GROQ_MODEL ?? 'llama-3.3-70b-versatile';

  console.log('\n┌──────────────────────────────────────────────────────┐');
  console.log('│           Code-Mind  —  ResolverAgent (Groq)          │');
  console.log('└──────────────────────────────────────────────────────┘');
  console.log(`\n🔍 Target function  : ${report.targetFunctionName}`);
  console.log(`⚡ Groq model       : ${resolvedModel}`);

  // ── Step 1: Build the execution graph ────────────────────────────────────
  console.log('\n📡 Step 1 — Retrieving execution graph from AST database...');
  const graph = await buildExecutionGraph(report.targetFunctionName);
  const { filePath, startLine, endLine } = graph.target;

  console.log(`   ✅ Graph built`);
  console.log(`   📄 File      : ${filePath}`);
  console.log(`   📍 Lines     : ${startLine}–${endLine}`);
  console.log(`   🔗 Callers   : ${graph.callers.length}`);
  console.log(`   🔗 Callees   : ${graph.callees.length}`);

  // ── Step 2: Build the prompt ──────────────────────────────────────────────
  console.log('\n📝 Step 2 — Constructing prompt...');
  const { systemPrompt, userPrompt } = buildPromptMessages(
    report,
    graph.formattedSummary
  );
  console.log('   ✅ Prompt ready');

  // ── Step 3: Call Groq ─────────────────────────────────────────────────────
  console.log(`\n🚀 Step 3 — Sending to Groq (${resolvedModel})...`);
  const client = getGroqClient();

  const completion = await client.chat.completions.create({
    model: resolvedModel,
    temperature: 0.1,   // Low temp → deterministic, precise code output
    max_tokens: 4096,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user',   content: userPrompt   },
    ],
  });

  const rawOutput = completion.choices[0]?.message?.content ?? '';

  if (!rawOutput.trim()) {
    throw new Error('[Code-Mind] ResolverAgent: Groq returned an empty response.');
  }

  console.log('   ✅ Response received');
  const usage = completion.usage;
  if (usage) {
    console.log(`   ℹ️  Tokens — prompt: ${usage.prompt_tokens}, completion: ${usage.completion_tokens}, total: ${usage.total_tokens}`);
  }

  // ── Step 4: Parse the <function_code> block ───────────────────────────────
  console.log('\n🔍 Step 4 — Extracting corrected function from response...');
  const correctedCode = extractFunctionCode(rawOutput);
  const lineCount = correctedCode.split('\n').length;
  console.log(`   ✅ Extracted ${lineCount} line(s) of corrected code`);

  // ── Step 5: Apply the fix to the source file ──────────────────────────────
  console.log(`\n✏️  Step 5 — Applying fix to source file...`);
  console.log(`   📄 ${filePath}  [lines ${startLine}–${endLine}]`);

  const result = applyFixToFile(filePath, startLine, endLine, correctedCode);

  console.log(`   ✅ Removed ${result.removedLineCount} old line(s), inserted ${result.insertedLineCount} new line(s)`);
  console.log('\n✨ ResolverAgent complete.\n');

  // ── Step 6: Return success message ───────────────────────────────────────
  return `Fix successfully applied to ${result.filePath} at lines ${result.startLine}–${result.endLine}.`;
}
