import fs from 'fs';
import path from 'path';
import type { ContentScanner, ScanResult, ScannedFile } from './index.js';
import type { Topic, Question } from '../types/InterviewSession.js';
import { getLLMClient, resolveModel, type LLMClient } from '../lib/llm.js';

const MD_EXTENSIONS = new Set(['.md', '.mdx', '.txt']);

export class MarkdownScanner implements ContentScanner {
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
          if (!['node_modules', '.git'].includes(entry.name)) {
            walk(fullPath);
          }
        } else if (MD_EXTENSIONS.has(path.extname(entry.name))) {
          const stat = fs.statSync(fullPath);
          results.push({
            path: fullPath,
            type: 'markdown',
            sizeBytes: stat.size,
          });
        }
      }
    };

    if (fs.statSync(sourcePath).isDirectory()) {
      walk(sourcePath);
    } else {
      const stat = fs.statSync(sourcePath);
      results.push({ path: sourcePath, type: 'markdown', sizeBytes: stat.size });
    }

    return results;
  }

  private async deriveTopics(files: ScannedFile[], focusAreas: string[], sourcePath: string, foundationContext?: string): Promise<Topic[]> {
    let targetFiles = files;
    if (focusAreas.length > 0) {
      targetFiles = files.filter(file =>
        focusAreas.some(area => new RegExp(area, 'i').test(file.path)),
      );
    }

    return Promise.all(
      targetFiles.map(async (file, index) => {
        const topicName = path.basename(file.path, path.extname(file.path))
          .replace(/[-_]/g, ' ')
          .replace(/\b\w/g, char => char.toUpperCase());

        return {
          id: `topic-${index + 1}`,
          name: topicName,
          estimatedMinutes: 15,
          relatedFiles: [file.path],
          questions: await this.generateQuestions(topicName, file, sourcePath, foundationContext),
          status: 'pending' as const,
          suggestedTemplate: 'WHY' as const,
        };
      }),
    );
  }

  private async generateQuestions(topicName: string, file: ScannedFile, sourcePath: string, foundationContext?: string): Promise<Question[]> {
    const client = getLLMClient();
    if (client) {
      try {
        return await generateQuestionsWithClaude(client, topicName, file, sourcePath, foundationContext);
      } catch {
        // Fall through
      }
    }
    return generateStaticQuestions(topicName, file);
  }
}

async function generateQuestionsWithClaude(
  client: LLMClient,
  topicName: string,
  file: ScannedFile,
  sourcePath: string,
  foundationContext?: string,
): Promise<Question[]> {
  let content = '';
  try {
    content = fs.readFileSync(file.path, 'utf-8').slice(0, 3000);
  } catch {
    return generateStaticQuestions(topicName, file);
  }

  const message = await client.messages.create({
    model: resolveModel('claude-sonnet-4-6'),
    max_tokens: 1024,
    system: `You are an expert at extracting knowledge from documentation. Given a document, identify gaps, missing rationale, undocumented decisions, and ambiguities. Generate interview questions that will fill these gaps. Return ONLY a JSON array, no other text.`,
    messages: [{
      role: 'user',
      content: `Document: ${path.relative(sourcePath, file.path)}

Content:
${content}

Generate 3-5 interview questions. Aim to cover these elicitation dimensions:
- WHY: missing rationale, undocumented decisions, rejected alternatives
- HOW: procedures or processes described but not explained
- RULES: constraints, conditions, eligibility rules implied but not stated
- WHAT: domain concepts, terminology, data definitions assumed but not defined
- EXCEPTIONS: edge cases, contradictions, known gaps, failure scenarios not addressed
${foundationContext ? `\nAlready documented context (do NOT ask about concepts already covered here — focus on gaps not captured in the following):\n${foundationContext}\n` : ''}
Return a JSON array:
[{ "question": "..." }]`,
    }],
  });

  const block = message.content[0];
  if (block.type !== 'text') return generateStaticQuestions(topicName, file);

  const raw = block.text.trim().replace(/^```json\n?/, '').replace(/\n?```$/, '');
  const parsed: Array<{ question: string }> = JSON.parse(raw);

  return parsed.map((item, index) => ({
    id: `q-claude-${index + 1}`,
    text: item.question,
    relatedFiles: [file.path],
    answered: false,
  }));
}

function generateStaticQuestions(topicName: string, file: ScannedFile): Question[] {
  return [
    {
      id: 'q-intent',
      text: `What is the intent and scope of "${topicName}"?`,
      relatedFiles: [file.path],
      answered: false,
    },
    {
      id: 'q-gaps',
      text: `What important context is missing or assumed in "${topicName}"?`,
      answered: false,
    },
    {
      id: 'q-decisions',
      text: `What key decisions or trade-offs does "${topicName}" capture?`,
      answered: false,
    },
  ];
}
