import fs from 'fs';
import path from 'path';
import type { ContentScanner, ScanResult, ScannedFile } from './index.js';
import type { Topic, Question, CodeContext } from '../types/InterviewSession.js';
import { getLLMClient, resolveModel, type LLMClient } from '../lib/llm.js';

const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx']);

interface ClaudeQuestion {
  question: string;
  file: string;
  startLine: number;
  endLine: number;
}

export class CodeScanner implements ContentScanner {
  async scan(sourcePath: string, focusAreas: string[] = [], foundationContext?: string): Promise<ScanResult> {
    const files = this.collectFiles(sourcePath);
    const topics = await this.deriveTopics(files, focusAreas, sourcePath, foundationContext);
    const estimatedTotalMinutes = topics.reduce((sum, topic) => sum + topic.estimatedMinutes, 0);

    return { fileCount: files.length, files, topics, estimatedTotalMinutes };
  }

  private collectFiles(sourcePath: string): ScannedFile[] {
    const results: ScannedFile[] = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!['node_modules', 'dist', '.git', 'coverage'].includes(entry.name)) {
            walk(fullPath);
          }
        } else if (CODE_EXTENSIONS.has(path.extname(entry.name))) {
          const stat = fs.statSync(fullPath);
          results.push({
            path: fullPath,
            type: entry.name.endsWith('.ts') || entry.name.endsWith('.tsx') ? 'typescript' : 'javascript',
            sizeBytes: stat.size,
          });
        }
      }
    };

    walk(sourcePath);
    return results;
  }

  private async deriveTopics(files: ScannedFile[], focusAreas: string[], sourcePath: string, foundationContext?: string): Promise<Topic[]> {
    const groups: Array<{ name: string; files: ScannedFile[] }> = [];

    if (focusAreas.length > 0) {
      // Use only focus areas when provided
      for (const area of focusAreas) {
        const areaFiles = files.filter(file => new RegExp(area, 'i').test(file.path));
        if (areaFiles.length > 0) {
          groups.push({ name: area, files: areaFiles });
        }
      }
    } else {
      // Default grouping when no focus areas
      const serviceFiles = files.filter(file => /service|handler|controller|manager/i.test(file.path));
      const integrationFiles = files.filter(file => /integration|client|adapter|connector/i.test(file.path));
      const ruleFiles = files.filter(file => /filter|validator|checker|policy|rule/i.test(file.path));

      if (serviceFiles.length > 0) groups.push({ name: 'Core Services', files: serviceFiles });
      if (integrationFiles.length > 0) groups.push({ name: 'Integrations', files: integrationFiles });
      if (ruleFiles.length > 0) groups.push({ name: 'Business Rules', files: ruleFiles });
    }

    // If no groups matched, fall back to treating all files as one group
    if (groups.length === 0 && files.length > 0) {
      groups.push({ name: 'Codebase Overview', files: files.slice(0, 10) });
    }

    return Promise.all(
      groups.map(async (group, index) => ({
        id: `topic-${index + 1}`,
        name: group.name,
        estimatedMinutes: Math.min(10 + group.files.length * 2, 30),
        relatedFiles: group.files.map(file => file.path),
        questions: await this.generateQuestions(group.name, group.files, sourcePath, foundationContext),
        status: 'pending' as const,
        suggestedTemplate: 'HOW' as const,
      })),
    );
  }

  private async generateQuestions(topicName: string, files: ScannedFile[], sourcePath: string, foundationContext?: string): Promise<Question[]> {
    const client = getLLMClient();
    if (client) {
      try {
        return await generateQuestionsWithClaude(client, topicName, files, sourcePath, foundationContext);
      } catch {
        // Fall through to static
      }
    }
    return generateStaticQuestions(topicName, files, sourcePath);
  }
}

async function generateQuestionsWithClaude(
  client: LLMClient,
  topicName: string,
  files: ScannedFile[],
  sourcePath: string,
  foundationContext?: string,
): Promise<Question[]> {
  const fileContents = files.slice(0, 5).map(file => {
    try {
      const content = fs.readFileSync(file.path, 'utf-8').slice(0, 2000);
      return `// ${path.relative(sourcePath, file.path)}\n${content}`;
    } catch {
      return `// ${path.relative(sourcePath, file.path)} (unreadable)`;
    }
  }).join('\n\n---\n\n');

  const message = await client.messages.create({
    model: resolveModel('claude-sonnet-4-6'),
    max_tokens: 1024,
    system: `You are an expert at extracting engineering knowledge. Given source code, generate focused interview questions that will help extract design intent, rationale, and operational knowledge from the engineer who wrote it. Return ONLY a JSON array, no other text.`,
    messages: [{
      role: 'user',
      content: `Topic: ${topicName}

Source files:
${fileContents}

Generate 4-6 interview questions. For each question, identify the most relevant file and line range from the code above.
${foundationContext ? `\nAlready documented context (do NOT ask about concepts already covered here — focus on gaps, rationale, and decisions not captured):\n${foundationContext}\n` : ''}
Return a JSON array in this exact format:
[
  {
    "question": "Why was X designed this way?",
    "file": "relative/path/to/file.ts",
    "startLine": 10,
    "endLine": 30
  }
]

Generate questions across these five elicitation dimensions — aim for at least one per dimension:
- WHY: decisions, rationale, rejected alternatives, trade-offs
- HOW: procedures, operational steps, recovery, maintenance
- RULES: constraints, validation logic, eligibility, permissions, policies
- WHAT: domain concepts, data definitions, system boundaries, invariants, terminology
- EXCEPTIONS: edge cases, overrides, failure modes, special handling, known limitations`,
    }],
  });

  const block = message.content[0];
  if (block.type !== 'text') return generateStaticQuestions(topicName, files, sourcePath);

  const raw = block.text.trim().replace(/^```json\n?/, '').replace(/\n?```$/, '');
  const parsed: ClaudeQuestion[] = JSON.parse(raw);

  return parsed.map((item, index) => {
    const absoluteFile = path.join(sourcePath, item.file);
    const codeContext = extractCodeContext(absoluteFile, item.file, item.startLine, item.endLine);
    const relatedFile = fs.existsSync(absoluteFile) ? absoluteFile : files[0]?.path;

    return {
      id: `q-claude-${index + 1}`,
      text: item.question,
      relatedFiles: relatedFile ? [relatedFile] : [],
      answered: false,
      codeContext: codeContext ?? undefined,
    };
  });
}

function generateStaticQuestions(topicName: string, files: ScannedFile[], sourcePath: string): Question[] {
  const primaryFile = files[0];
  const heuristicContext = primaryFile
    ? extractCodeContext(primaryFile.path, path.relative(sourcePath, primaryFile.path), 1, 40)
    : undefined;

  return [
    {
      id: 'q-why',
      text: `Why was ${topicName} designed this way?`,
      relatedFiles: files.slice(0, 3).map(file => file.path),
      answered: false,
      codeContext: heuristicContext ?? undefined,
    },
    {
      id: 'q-how',
      text: `Walk me through how ${topicName} works end-to-end.`,
      relatedFiles: files.slice(0, 3).map(file => file.path),
      answered: false,
    },
    {
      id: 'q-tradeoffs',
      text: `What alternatives were considered for ${topicName} and why were they rejected?`,
      answered: false,
    },
    {
      id: 'q-edge',
      text: `What are the most important edge cases or failure modes in ${topicName}?`,
      answered: false,
    },
  ];
}

export function extractCodeContext(
  absolutePath: string,
  relativePath: string,
  startLine: number,
  endLine: number,
): CodeContext | null {
  try {
    const lines = fs.readFileSync(absolutePath, 'utf-8').split('\n');
    const start = Math.max(0, startLine - 1);
    const end = Math.min(lines.length, endLine);
    const snippet = lines.slice(start, end).join('\n');
    const ext = path.extname(absolutePath).slice(1);
    const language = ext === 'tsx' ? 'typescript' : ext === 'jsx' ? 'javascript' : ext || 'text';

    return {
      file: relativePath,
      startLine,
      endLine: end,
      snippet,
      language,
    };
  } catch {
    return null;
  }
}
