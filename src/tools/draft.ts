import fs from 'fs';
import path from 'path';
import type { GenerateDocumentationInput } from './definitions.js';
import { findSessionFile, saveSession } from './interview.js';
import type { InterviewSession, Topic, DocumentTemplate, Question } from '../types/InterviewSession.js';
import type { DocumentationOutput, SessionIndex } from '../types/DocumentationOutput.js';
import { getLLMClient, resolveModel } from '../lib/llm.js';

const TEMPLATE_GUIDES: Record<DocumentTemplate, string> = {
  WHY: `Produce a markdown document explaining WHY this was designed this way. Include:
## Problem Context — what problem does this solve?
## Design Decision — what was chosen and why?
### Alternatives Considered — table of options and why each was rejected
### Trade-offs — benefits and costs
## When to Use — guidance for future decisions
## Examples — concrete examples from the interview`,

  HOW: `Produce a markdown document explaining HOW this process works. Include:
## Overview — high-level description
## Step-by-Step Process — numbered steps with code references
## Flow Diagram — mermaid sequenceDiagram if applicable
## Edge Cases — important edge cases and failure modes
## Examples — concrete walkthrough`,

  RULES: `Produce a markdown document cataloguing the business rules. For each rule include:
## Rule N: [Name]
**Condition:** when does it apply?
**Action:** what happens?
**Why:** business rationale
**Code:** file references
**Example:** concrete example`,

  FLOW: `Produce a markdown document describing the workflow. Include:
## Actors — who/what is involved
## Flow Diagram — mermaid sequenceDiagram
## Detailed Steps — happy path step by step
## Unhappy Paths — error scenarios with recovery
## Preconditions and Postconditions`,
};

async function synthesiseWithClaude(
  template: DocumentTemplate,
  topicName: string,
  answeredQuestions: Question[],
  codeRefs: string,
): Promise<string | null> {
  const client = getLLMClient();
  if (!client) return null;

  const qaBlock = answeredQuestions
    .map(question => `Q: ${question.text}\nA: ${question.answer ?? '(no answer)'}`)
    .join('\n\n');

  try {
    const message = await client.messages.create({
      model: resolveModel('claude-sonnet-4-6'),
      max_tokens: 2048,
      system: `You are a technical documentation writer. Given Q&A from an SME interview, produce polished markdown documentation. The interview covered five knowledge dimensions: WHY (decisions/rationale), HOW (procedures/steps), RULES (constraints/policies), WHAT (concepts/definitions), and EXCEPTIONS (edge cases/failure modes). Incorporate answers from all relevant dimensions into the document — do not discard WHAT or EXCEPTIONS answers. Follow the template structure exactly. Be concise and factual. Do not invent information not present in the answers. Always end with a footer containing Last Updated, Reviewed By (leave blank), and Interview Session (leave blank).`,
      messages: [{
        role: 'user',
        content: `Topic: ${topicName}
Template type: ${template}

Template instructions:
${TEMPLATE_GUIDES[template]}

Q&A Transcript:
${qaBlock}

${codeRefs ? `Code References:\n${codeRefs}` : ''}

Produce the full markdown document now.`,
      }],
    });

    const block = message.content[0];
    if (block.type === 'text') return block.text;
  } catch {
    // Fall through to static render
  }

  return null;
}

export async function generateDocumentation(input: GenerateDocumentationInput): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const { session_id, topics, template, include_code_refs } = input;

  const sessionFile = findSessionFile(session_id);
  if (!sessionFile) throw new Error(`Session not found: ${session_id}`);
  const session: InterviewSession = JSON.parse(fs.readFileSync(sessionFile, 'utf-8'));

  const outputs = await generateDocumentationForSession(session, topics, template, include_code_refs);
  writeSessionIndex(session, outputs);

  const lines = [
    `# Documentation Generated`,
    ``,
    `**Session:** ${session_id}`,
    `**Output:** ${session.outputPath}`,
    ``,
    `## Files Written (${outputs.length})`,
    ...outputs.map(output => `- \`${path.basename(output.outputPath)}\``),
    ``,
    `Run \`review_documentation\` on each file to approve.`,
  ];

  return { content: [{ type: 'text', text: lines.join('\n') }] };
}

export async function generateDocumentationForSession(
  session: InterviewSession,
  topicFilter?: string[],
  templateOverride?: DocumentTemplate,
  includeCodeRefs = true,
): Promise<DocumentationOutput[]> {
  const targetTopics = topicFilter
    ? session.topics.filter(topic => topicFilter.some(filter => topic.name.toLowerCase().includes(filter.toLowerCase())))
    : session.topics.filter(topic => topic.status === 'drafted' || topic.status === 'in_progress');

  const outputs: DocumentationOutput[] = [];

  for (const topic of targetTopics) {
    const template = templateOverride ?? topic.suggestedTemplate;
    const content = await renderTemplate(template, topic, session, includeCodeRefs);
    const filename = `${topic.name.replace(/\s+/g, '_').toUpperCase()}_${template}.md`;
    const outputPath = path.join(session.outputPath, filename);

    fs.writeFileSync(outputPath, content);

    const output: DocumentationOutput = {
      sessionId: session.id,
      topicId: topic.id,
      topicName: topic.name,
      template,
      outputPath,
      content,
      approved: false,
      generatedAt: new Date().toISOString(),
    };

    topic.outputFile = outputPath;
    outputs.push(output);
  }

  saveSession(session);
  return outputs;
}

async function renderTemplate(
  template: DocumentTemplate,
  topic: Topic,
  session: InterviewSession,
  includeCodeRefs: boolean,
): Promise<string> {
  const answeredQuestions = topic.questions.filter(question => question.answered && question.answer);

  const codeRefs = includeCodeRefs && topic.relatedFiles.length > 0
    ? topic.relatedFiles.map(filePath => `- \`${path.relative(session.sourcePath, filePath)}\``).join('\n')
    : '';

  const footer = [
    `---`,
    `**Last Updated:** ${new Date().toISOString().split('T')[0]}`,
    `**Reviewed By:**`,
    `**Interview Session:** ${session.id}`,
  ].join('\n');

  // Try Claude synthesis first
  const synthesised = await synthesiseWithClaude(template, topic.name, answeredQuestions, codeRefs);
  if (synthesised) {
    return synthesised;
  }

  // Static fallback
  const answersSection = answeredQuestions.length > 0
    ? answeredQuestions.map(question => `**Q:** ${question.text}\n\n**A:** ${question.answer ?? ''}`).join('\n\n---\n\n')
    : session.transcript
        .filter(entry => entry.topicId === topic.id && entry.role === 'sme')
        .map(entry => entry.content)
        .join('\n\n') || '*[No answers recorded — conduct the interview first]*';

  const codeRefsSection = codeRefs ? `\n## Implementation Evidence\n${codeRefs}` : '';

  const staticTemplates: Record<DocumentTemplate, string> = {
    WHY: `# ${topic.name}\n\n## Problem Context\n*[Extracted from interview]*\n\n${answersSection}${codeRefsSection}\n\n## Design Decision\n*[TODO: summarise from answers above]*\n\n### Alternatives Considered\n*[TODO]*\n\n### Trade-offs\n**Benefits:**\n- *[TODO]*\n\n**Costs:**\n- *[TODO]*\n\n## When to Use\n*[TODO]*\n\n${footer}\n`,
    HOW: `# How ${topic.name} Works\n\n## Overview\n*[Extracted from interview]*\n\n${answersSection}${codeRefsSection}\n\n## Step-by-Step Process\n\n### Step 1\n*[TODO: extract from answers]*\n\n## Edge Cases\n*[TODO]*\n\n${footer}\n`,
    RULES: `# ${topic.name} Rules\n\n${answersSection}${codeRefsSection}\n\n${footer}\n`,
    FLOW: `# ${topic.name} Flow\n\n## Actors\n*[TODO]*\n\n## Flow Summary\n${answersSection}${codeRefsSection}\n\n${footer}\n`,
  };

  return staticTemplates[template];
}

export function writeSessionIndex(session: InterviewSession, outputs: DocumentationOutput[]): void {
  const indexLines = [
    `# Knowledge Extraction: ${path.basename(session.sourcePath)}`,
    ``,
    `**Session ID:** \`${session.id}\``,
    `**Source:** \`${session.sourcePath}\``,
    `**Generated:** ${new Date().toISOString().split('T')[0]}`,
    ``,
    `## Documents`,
    ``,
    ...outputs.map(output => `- [${output.topicName} (${output.template})](${path.basename(output.outputPath)}) ${output.approved ? '✓ Approved' : ''}`),
  ];

  fs.writeFileSync(path.join(session.outputPath, 'README.md'), indexLines.join('\n'));

  const metadata: SessionIndex = {
    sessionId: session.id,
    sourcePath: session.sourcePath,
    generatedAt: new Date().toISOString(),
    documents: outputs.map(output => ({
      topicName: output.topicName,
      file: path.basename(output.outputPath),
      template: output.template,
      approved: output.approved,
    })),
  };

  fs.writeFileSync(
    path.join(session.outputPath, '_session_metadata.json'),
    JSON.stringify(metadata, null, 2),
  );
}
