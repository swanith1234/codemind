import simpleGit, { SimpleGit } from 'simple-git';
import { Octokit } from '@octokit/rest';
import * as path from 'path';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface CommitResult {
  branchName: string;
  commitHash: string;
  repoPath: string;
}

export interface PullRequestResult {
  prUrl: string;
  prNumber: number;
  branchName: string;
}

// ─── Config Helpers ───────────────────────────────────────────────────────────

function requireEnv(key: string): string {
  const val = process.env[key];
  if (!val) {
    throw new Error(
      `[Code-Mind] gitManager: Environment variable "${key}" is not set. ` +
        `Add it to your .env file before running the agent.`
    );
  }
  return val;
}

/**
 * Parses a GitHub remote URL (HTTPS or SSH) into owner/repo pair.
 *
 * Supported formats:
 *   https://github.com/owner/repo.git
 *   git@github.com:owner/repo.git
 */
function parseGitHubRemote(remoteUrl: string): { owner: string; repo: string } {
  // HTTPS: https://github.com/owner/repo.git
  const httpsMatch = remoteUrl.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(\.git)?$/);
  if (httpsMatch) {
    return { owner: httpsMatch[1], repo: httpsMatch[2] };
  }
  throw new Error(
    `[Code-Mind] gitManager: Could not parse GitHub owner/repo from remote URL: "${remoteUrl}". ` +
      `Ensure the remote is a github.com URL.`
  );
}

// ─── Git Operations ───────────────────────────────────────────────────────────

/**
 * Detects the git repository root for a given file path.
 * Walks up the directory tree until it finds a `.git` folder.
 */
async function findRepoRoot(filePath: string): Promise<string> {
  const git = simpleGit(path.dirname(filePath));
  try {
    const root = await git.revparse(['--show-toplevel']);
    return root.trim();
  } catch {
    throw new Error(
      `[Code-Mind] gitManager: "${filePath}" does not appear to be inside a git repository.`
    );
  }
}

/**
 * Creates a new branch off the current HEAD, stages the modified file,
 * and commits it with a standard Code-Mind commit message.
 *
 * Branch naming convention: autofix-<traceId>
 *
 * @param filePath     - Absolute path of the file modified by the AST Line-Slicer
 * @param functionName - Name of the function that was patched
 * @param traceId      - Unique trace ID from the crash webhook
 * @returns            - Branch name, commit hash, and repo root path
 */
export async function branchAndCommit(
  filePath: string,
  functionName: string,
  traceId: string
): Promise<CommitResult> {
  const repoPath = await findRepoRoot(filePath);
  const git: SimpleGit = simpleGit(repoPath);

  const branchName = `autofix-${traceId}`;

  console.log(`\n🌿 [gitManager] Creating branch: ${branchName}`);
  console.log(`   Repo root : ${repoPath}`);
  console.log(`   File      : ${filePath}`);

  // ── Ensure working tree is clean enough to branch ────────────────────
  const relativeFilePath = path.relative(repoPath, filePath);
  // Verify working tree is accessible before branching
  await git.status();
  await git.checkoutLocalBranch(branchName);
  console.log(`   ✅ Checked out branch: ${branchName}`);

  // ── Stage the patched file ────────────────────────────────────────────
  await git.add(relativeFilePath);
  console.log(`   ✅ Staged: ${relativeFilePath}`);

  // ── Commit ────────────────────────────────────────────────────────────
  const commitMessage = [
    `fix(autofix): patch ${functionName} via Code-Mind AST Resolver`,
    ``,
    `Trace ID : ${traceId}`,
    `File     : ${relativeFilePath}`,
    `Agent    : Code-Mind ResolverAgent (Groq / llama-3.3-70b-versatile)`,
    ``,
    `This commit was generated automatically by the Code-Mind debugging loop.`,
    `Review the changes carefully before merging.`,
  ].join('\n');

  const commitResult = await git.commit(commitMessage, [relativeFilePath]);
  const commitHash = commitResult.commit || 'unknown';
  console.log(`   ✅ Committed: ${commitHash}`);

  return { branchName, commitHash, repoPath };
}

// ─── GitHub PR Operations ─────────────────────────────────────────────────────

/**
 * Pushes the autofix branch to the GitHub remote and opens a Pull Request
 * with a well-formatted description including the original error and cURL command.
 *
 * Reads from environment:
 *   GITHUB_TOKEN  - Personal access token / fine-grained token with repo write access
 *   GITHUB_REMOTE - Remote name to push to (default: "origin")
 *
 * @param repoPath     - Local git repo root (from branchAndCommit result)
 * @param branchName   - The autofix branch name to push
 * @param functionName - Patched function name (for PR title)
 * @param errorMessage - Original error message from the crash
 * @param curlCommand  - The redacted cURL that triggered the crash
 * @param traceId      - Trace ID linking this PR to the RuntimeLog
 * @returns            - PR URL, PR number, and branch name
 */
export async function raisePullRequest(
  repoPath: string,
  branchName: string,
  functionName: string,
  errorMessage: string,
  curlCommand: string,
  traceId: string
): Promise<PullRequestResult> {
  const token = requireEnv('GITHUB_TOKEN');
  const remoteName = process.env.GITHUB_REMOTE ?? 'origin';

  const git: SimpleGit = simpleGit(repoPath);

  // ── Push the branch ───────────────────────────────────────────────────
  console.log(`\n📤 [gitManager] Pushing ${branchName} to ${remoteName}...`);
  await git.push(remoteName, branchName, ['--set-upstream']);
  console.log(`   ✅ Branch pushed`);

  // ── Resolve owner / repo from remote URL ─────────────────────────────
  const remotes = await git.getRemotes(true);
  const remote = remotes.find((r) => r.name === remoteName);
  if (!remote) {
    throw new Error(`[Code-Mind] gitManager: Remote "${remoteName}" not found in repo.`);
  }
  const { owner, repo } = parseGitHubRemote(remote.refs.push ?? remote.refs.fetch);

  // ── Determine base branch ─────────────────────────────────────────────
  // Use the branch that was current before we created the autofix branch.
  // Fall back to "main" if we can't detect it.
  let baseBranch = 'main';
  try {
    const branches = await git.branch();
    // The autofix branch is current; pick the most recent non-autofix branch
    const candidate = branches.all.find(
      (b) => !b.startsWith('autofix-') && !b.includes('remotes/')
    );
    if (candidate) baseBranch = candidate;
  } catch { /* use 'main' */ }

  // ── Build PR body ─────────────────────────────────────────────────────
  const now = new Date().toISOString();
  const prBody = `
## 🤖 Code-Mind Automated Fix

| Field | Value |
|-------|-------|
| 🆔 Trace ID | \`${traceId}\` |
| 🔧 Function | \`${functionName}\` |
| 🕒 Detected | ${now} |
| 🔀 Branch | \`${branchName}\` |

---

### ❌ Original Error

\`\`\`
${errorMessage.slice(0, 2000)}${errorMessage.length > 2000 ? '\n...[truncated]' : ''}
\`\`\`

---

### 🌐 Triggering Request (Redacted)

\`\`\`bash
${curlCommand}
\`\`\`

---

### ✅ What Code-Mind Did

1. Detected the crash via the global error sentinel middleware.
2. Queried the AST database for the execution graph of \`${functionName}\`.
3. Sent the graph + error context to Groq (\`llama-3.3-70b-versatile\`).
4. Parsed the \`<function_code>\` XML tag from the LLM response.
5. Used the AST Line-Slicer to surgically replace lines \`startLine–endLine\` in the source file.
6. Created this branch and PR automatically.

> ⚠️ **Review carefully before merging.** AI-generated fixes may require human validation.
`.trim();

  // ── Create PR via Octokit ─────────────────────────────────────────────
  const octokit = new Octokit({ auth: token });

  console.log(`\n🐙 [gitManager] Opening PR on ${owner}/${repo}...`);

  const { data: pr } = await octokit.pulls.create({
    owner,
    repo,
    title: `🤖 [Code-Mind] autofix: patch \`${functionName}\` (trace: ${traceId.slice(0, 8)})`,
    head: branchName,
    base: baseBranch,
    body: prBody,
    draft: false,
  });

  console.log(`   ✅ PR #${pr.number} opened: ${pr.html_url}`);

  return {
    prUrl: pr.html_url,
    prNumber: pr.number,
    branchName,
  };
}
