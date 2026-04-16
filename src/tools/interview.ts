import fs from 'fs';
import path from 'path';
import type { ConductInterviewInput } from './definitions.js';
import type { InterviewSession, Topic, Question, TranscriptEntry } from '../types/InterviewSession.js';

const IDE = process.env.KNOWLEDGE_EXTRACTOR_IDE ?? 'cursor';

function buildFileLink(absolutePath: string, startLine: number, label: string): string {
  if (IDE === 'none') return `\`${label}\``;
  const scheme = IDE === 'vscode' ? 'vscode' : 'cursor';
  return `[${label}](${scheme}://file/${absolutePath}:${startLine})`;
}

function formatQuestion(
  session: InterviewSession,
  topic: Topic,
  question: Question,
  questionIndex: number,
  totalQuestions: number,
  readBack: boolean,
): string {
  const lines: string[] = [
    `**Question ${questionIndex} of ${totalQuestions}:** ${question.text}`,
  ];

  if (question.codeContext) {
    const absoluteFile = path.join(session.sourcePath, question.codeContext.file);
    const label = `${path.basename(question.codeContext.file)}:${question.codeContext.startLine}–${question.codeContext.endLine}`;
    lines.push('');
    lines.push(`Open in editor: ${buildFileLink(absoluteFile, question.codeContext.startLine, label)}`);
    lines.push('');
    lines.push(`\`\`\`${question.codeContext.language}`);
    lines.push(`// ${label}`);
    lines.push(question.codeContext.snippet);
    lines.push('```');
  } else if (question.relatedFiles && question.relatedFiles.length > 0) {
    const refs = question.relatedFiles.slice(0, 3).map(filePath => path.relative(session.sourcePath, filePath)).join(', ');
    lines.push('');
    lines.push(`*Reference: ${refs}*`);
  }

  lines.push('');
  lines.push(`*(Answer below, say "skip" to skip, or "done" to finish this topic.)*`);

  return lines.join('\n');
}

export async function conductInterview(input: ConductInterviewInput): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const { session_id, answer, topic: topicFilter, auto_draft, read_back } = input;

  const session = loadSession(session_id);

  // --- Answer path ---
  if (answer !== undefined) {
    const inProgressTopic = session.topics.find(topic => topic.status === 'in_progress');
    if (!inProgressTopic) {
      return { content: [{ type: 'text', text: 'No topic is currently in progress. Call conduct_interview without an answer to start a topic.' }] };
    }

    const normalised = answer.trim().toLowerCase();

    if (normalised === 'done') {
      // Mark all remaining questions as skipped
      inProgressTopic.questions
        .filter(question => !question.answered)
        .forEach(question => { question.answered = true; });
      return finishTopic(session, inProgressTopic, auto_draft);
    }

    const currentQuestion = inProgressTopic.questions.find(question => !question.answered);
    if (!currentQuestion) {
      // All questions already answered — finish the topic
      return finishTopic(session, inProgressTopic, auto_draft);
    }

    if (normalised === 'skip') {
      currentQuestion.answered = true;
    } else {
      currentQuestion.answered = true;
      currentQuestion.answer = answer;
      const smeEntry: TranscriptEntry = {
        topicId: inProgressTopic.id,
        questionId: currentQuestion.id,
        role: 'sme',
        content: answer,
        timestamp: new Date().toISOString(),
      };
      session.transcript.push(smeEntry);
    }

    saveSession(session);

    const remaining = inProgressTopic.questions.filter(question => !question.answered);
    if (remaining.length === 0) {
      return finishTopic(session, inProgressTopic, auto_draft);
    }

    const answeredCount = inProgressTopic.questions.filter(question => question.answered).length;
    const nextQuestion = remaining[0];
    const text = formatQuestion(session, inProgressTopic, nextQuestion, answeredCount + 1, inProgressTopic.questions.length, read_back);
    return { content: [{ type: 'text', text }] };
  }

  // --- Start/resume path ---
  const targetTopic = topicFilter
    ? session.topics.find(topic => topic.name.toLowerCase().includes(topicFilter.toLowerCase()))
    : session.topics.find(topic => topic.status === 'pending');

  if (!targetTopic) {
    const allDone = session.topics.every(topic => topic.status === 'approved' || topic.status === 'drafted');
    const message = allDone
      ? `All topics have been covered. Run \`generate_documentation\` to produce final docs.`
      : topicFilter
        ? `Topic matching "${topicFilter}" not found. Available topics: ${session.topics.map(topic => topic.name).join(', ')}`
        : `No pending topics remaining.`;
    return { content: [{ type: 'text', text: message }] };
  }

  targetTopic.status = 'in_progress';
  session.status = 'in_progress';
  session.updatedAt = new Date().toISOString();

  const totalTopics = session.topics.length;
  const currentTopicIndex = session.topics.findIndex(topic => topic.id === targetTopic.id) + 1;
  const firstQuestion = targetTopic.questions.find(question => !question.answered);

  if (!firstQuestion) {
    return finishTopic(session, targetTopic, auto_draft);
  }

  const header = [
    `## Topic ${currentTopicIndex}/${totalTopics}: ${targetTopic.name}`,
    `**Estimated time:** ~${targetTopic.estimatedMinutes} min`,
    targetTopic.relatedFiles.length > 0
      ? `**Related files:** ${targetTopic.relatedFiles.slice(0, 5).map(filePath => path.relative(session.sourcePath, filePath)).join(', ')}`
      : '',
    '',
    `${targetTopic.questions.length} question${targetTopic.questions.length !== 1 ? 's' : ''} for this topic.`,
    auto_draft ? 'Drafting documentation in real-time as you answer.' : '',
    '',
    '---',
    '',
  ].filter(line => line !== '');

  const agentEntry: TranscriptEntry = {
    topicId: targetTopic.id,
    role: 'agent',
    content: header.join('\n'),
    timestamp: new Date().toISOString(),
  };
  session.transcript.push(agentEntry);
  saveSession(session);

  const questionText = formatQuestion(session, targetTopic, firstQuestion, 1, targetTopic.questions.length, read_back);
  const text = header.join('\n') + questionText;

  return { content: [{ type: 'text', text }] };
}

async function finishTopic(
  session: InterviewSession,
  topic: Topic,
  autoDraft: boolean,
): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  topic.status = 'drafted';
  saveSession(session);

  const lines: string[] = [`Topic **${topic.name}** complete.`];

  if (autoDraft) {
    try {
      // Lazy import to avoid circular dep at module load time
      const { generateDocumentationForSession } = await import('./draft.js');
      const outputs = await generateDocumentationForSession(session, [topic.name]);
      if (outputs.length > 0) {
        lines.push(``, `Draft written: \`${path.basename(outputs[0].outputPath)}\``);
      }
    } catch (error) {
      lines.push(``, `Auto-draft failed: ${(error as Error).message}`);
    }
  }

  const nextPending = session.topics.find(topic => topic.status === 'pending');
  if (nextPending) {
    lines.push(``, `Next topic: **${nextPending.name}**. Call \`conduct_interview\` again to continue.`);
  } else {
    lines.push(``, `All topics covered. Run \`generate_documentation\` to produce final docs.`);
  }

  return { content: [{ type: 'text', text: lines.join('\n') }] };
}

export function loadSession(sessionId: string): InterviewSession {
  const tmpPath = `/tmp/${sessionId}.session.json`;
  if (fs.existsSync(tmpPath)) {
    return JSON.parse(fs.readFileSync(tmpPath, 'utf-8')) as InterviewSession;
  }

  const found = findSessionFile(sessionId);
  if (found) {
    return JSON.parse(fs.readFileSync(found, 'utf-8')) as InterviewSession;
  }

  throw new Error(
    `Session not found: ${sessionId}. Ensure the output_path from prepare_interview is accessible.`,
  );
}

export function loadSessionFromPath(outputPath: string, sessionId: string): InterviewSession {
  const sessionFile = path.join(outputPath, `${sessionId}.session.json`);
  if (!fs.existsSync(sessionFile)) {
    throw new Error(`Session file not found: ${sessionFile}`);
  }
  return JSON.parse(fs.readFileSync(sessionFile, 'utf-8')) as InterviewSession;
}

export function saveSession(session: InterviewSession): void {
  const sessionFile = path.join(session.outputPath, `${session.id}.session.json`);
  session.updatedAt = new Date().toISOString();
  fs.writeFileSync(sessionFile, JSON.stringify(session, null, 2));
}

export function findSessionFile(sessionId: string): string | null {
  const searchRoots = [process.cwd(), process.env.HOME ?? '/tmp'];
  for (const root of searchRoots) {
    const found = findInDir(root, `${sessionId}.session.json`, 4);
    if (found) return found;
  }
  return null;
}

function findInDir(dir: string, filename: string, maxDepth: number): string | null {
  if (maxDepth === 0) return null;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === filename) return path.join(dir, entry.name);
      if (entry.isDirectory() && !['node_modules', '.git', 'dist'].includes(entry.name)) {
        const result = findInDir(path.join(dir, entry.name), filename, maxDepth - 1);
        if (result) return result;
      }
    }
  } catch {
    // Skip unreadable dirs
  }
  return null;
}
