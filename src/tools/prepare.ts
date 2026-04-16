import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { PrepareInterviewInput } from './definitions.js';
import { createScanner } from '../scanners/index.js';
import type { InterviewSession, SourceType } from '../types/InterviewSession.js';

export async function prepareInterview(input: PrepareInterviewInput): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const { source_path, source_type, foundation_docs = [], output_path, focus_areas = [] } = input;

  if (!fs.existsSync(source_path)) {
    throw new Error(`source_path does not exist: ${source_path}`);
  }

  fs.mkdirSync(output_path, { recursive: true });

  // Resolve auto type by inspecting contents
  let resolvedType = source_type;
  if (source_type === 'auto') {
    resolvedType = detectSourceType(source_path);
  }

  // Read foundation doc contents to pass as context to question generation
  const foundationContext = foundation_docs
    .filter(docPath => fs.existsSync(docPath))
    .map(docPath => {
      const content = fs.readFileSync(docPath, 'utf-8').slice(0, 3000);
      return `--- ${path.basename(docPath)} ---\n${content}`;
    })
    .join('\n\n');

  const scanner = createScanner(source_type, resolvedType);
  const scanResult = await scanner.scan(source_path, focus_areas, foundationContext || undefined);

  const sessionId = crypto.randomUUID();
  const session: InterviewSession = {
    id: sessionId,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    status: 'prepared',
    sourcePath: source_path,
    sourceType: resolvedType as SourceType,
    outputPath: output_path,
    foundationDocs: foundation_docs,
    focusAreas: focus_areas,
    topics: scanResult.topics,
    transcript: [],
  };

  const sessionFile = path.join(output_path, `${sessionId}.session.json`);
  fs.writeFileSync(sessionFile, JSON.stringify(session, null, 2));

  const topicLines = session.topics
    .map((topic, index) =>
      `${index + 1}. **${topic.name}** (~${topic.estimatedMinutes} min)\n` +
      `   Files: ${topic.relatedFiles.slice(0, 3).map(filePath => path.basename(filePath)).join(', ') || 'n/a'}\n` +
      `   Questions: ${topic.questions.length}`
    )
    .join('\n');

  const summary = [
    `# Interview Plan Ready`,
    ``,
    `**Session ID:** \`${sessionId}\``,
    `**Source:** ${source_path}`,
    `**Output:** ${output_path}`,
    `**Estimated Duration:** ~${scanResult.estimatedTotalMinutes} minutes`,
    foundation_docs.length > 0 ? `**Foundation Docs:** ${foundation_docs.length} loaded` : '',
    ``,
    `## Topics (${session.topics.length})`,
    ``,
    topicLines,
    ``,
    `To start the interview run: \`conduct_interview\` with session_id \`${sessionId}\``,
  ]
    .filter(line => line !== undefined)
    .join('\n');

  return { content: [{ type: 'text', text: summary }] };
}

function detectSourceType(sourcePath: string): SourceType {
  if (!fs.statSync(sourcePath).isDirectory()) return 'docs';

  let codeCount = 0;
  let docCount = 0;

  const walk = (dir: string, depth: number) => {
    if (depth > 3) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && !['node_modules', 'dist', '.git'].includes(entry.name)) {
        walk(path.join(dir, entry.name), depth + 1);
      } else {
        const ext = path.extname(entry.name);
        if (['.ts', '.tsx', '.js', '.jsx'].includes(ext)) codeCount++;
        else if (['.md', '.mdx', '.txt'].includes(ext)) docCount++;
      }
    }
  };

  walk(sourcePath, 0);

  if (codeCount === 0 && docCount === 0) return 'mixed';
  if (codeCount > docCount * 2) return 'code';
  if (docCount > codeCount * 2) return 'docs';
  return 'mixed';
}
