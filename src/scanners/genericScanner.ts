import fs from 'fs';
import path from 'path';
import type { ContentScanner, ScanResult, ScannedFile } from './index.js';
import type { Topic, Question } from '../types/InterviewSession.js';
import { getLLMClient, resolveModel, type LLMClient } from '../lib/llm.js';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '__pycache__']);

interface ClaudeCluster {
  topicName: string;
  files: string[];
  questions: Array<{ question: string }>;
}

export class GenericScanner implements ContentScanner {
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
          if (!SKIP_DIRS.has(entry.name)) walk(fullPath);
        } else {
          const stat = fs.statSync(fullPath);
          if (stat.size < 1_000_000) {
            results.push({ path: fullPath, type: 'other', sizeBytes: stat.size });
          }
        }
      }
    };

    if (fs.statSync(sourcePath).isDirectory()) {
      walk(sourcePath);
    } else {
      const stat = fs.statSync(sourcePath);
      results.push({ path: sourcePath, type: 'other', sizeBytes: stat.size });
    }

    return results;
  }

  private async deriveTopics(files: ScannedFile[], focusAreas: string[], sourcePath: string, foundationContext?: string): Promise<Topic[]> {
    const client = getLLMClient();
    if (client) {
      try {
        return await clusterWithClaude(client, files, focusAreas, sourcePath, foundationContext);
      } catch {
        // Fall through
      }
    }
    return generateStaticTopics(files, focusAreas);
  }
}

async function clusterWithClaude(
  client: LLMClient,
  files: ScannedFile[],
  focusAreas: string[],
  sourcePath: string,
  foundationContext?: string,
): Promise<Topic[]> {
  const fileList = files
    .slice(0, 30)
    .map(file => path.relative(sourcePath, file.path))
    .join('\n');

  const message = await client.messages.create({
    model: resolveModel('claude-sonnet-4-6'),
    max_tokens: 1500,
    system: `You are an expert at understanding content structure. Given a list of files, cluster them into meaningful topics and generate interview questions for each topic. Return ONLY a JSON array, no other text.`,
    messages: [{
      role: 'user',
      content: `Files to analyse:
${fileList}

${focusAreas.length > 0 ? `Focus areas: ${focusAreas.join(', ')}` : ''}
${foundationContext ? `\nAlready documented context (do NOT ask about concepts already covered here — focus on gaps, rationale, and decisions not captured):\n${foundationContext}\n` : ''}
Cluster these files into 2-5 meaningful topics. For each topic generate 3-4 interview questions spread across these elicitation dimensions:
- WHY: decisions, rationale, rejected alternatives
- HOW: procedures, operational steps, process flow
- RULES: constraints, validation, eligibility, policies
- WHAT: domain concepts, data definitions, system boundaries
- EXCEPTIONS: edge cases, failure modes, special handling

Return a JSON array:
[
  {
    "topicName": "Topic Name",
    "files": ["relative/path.ext"],
    "questions": [{ "question": "..." }]
  }
]`,
    }],
  });

  const block = message.content[0];
  if (block.type !== 'text') return generateStaticTopics(files, focusAreas);

  const raw = block.text.trim().replace(/^```json\n?/, '').replace(/\n?```$/, '');
  const clusters: ClaudeCluster[] = JSON.parse(raw);

  return clusters.map((cluster, index) => {
    const absoluteFiles = cluster.files
      .map(relativePath => path.join(sourcePath, relativePath))
      .filter(absolutePath => fs.existsSync(absolutePath));

    return {
      id: `topic-${index + 1}`,
      name: cluster.topicName,
      estimatedMinutes: 20,
      relatedFiles: absoluteFiles,
      questions: cluster.questions.map((item, qIndex) => ({
        id: `q-claude-${qIndex + 1}`,
        text: item.question,
        relatedFiles: absoluteFiles.slice(0, 2),
        answered: false,
      })),
      status: 'pending' as const,
      suggestedTemplate: 'HOW' as const,
    };
  });
}

function generateStaticTopics(files: ScannedFile[], focusAreas: string[]): Topic[] {
  const staticQuestions: Question[] = [
    {
      id: 'q-overview',
      text: 'Give me an overview of what this content covers and its purpose.',
      answered: false,
    },
    {
      id: 'q-why',
      text: 'Why does this content exist? What problem does it solve?',
      answered: false,
    },
    {
      id: 'q-audience',
      text: 'Who is the intended audience and how should they use this?',
      answered: false,
    },
  ];

  return [{
    id: 'topic-1',
    name: focusAreas[0] ?? 'General Content',
    estimatedMinutes: 20,
    relatedFiles: files.map(file => file.path),
    questions: staticQuestions,
    status: 'pending',
    suggestedTemplate: 'HOW',
  }];
}
