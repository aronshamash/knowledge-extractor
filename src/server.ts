import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { prepareInterview } from './tools/prepare.js';
import { conductInterview } from './tools/interview.js';
import { generateDocumentation } from './tools/draft.js';
import { reviewDocumentation } from './tools/review.js';

export function createServer(): McpServer {
  const server = new McpServer({
    name: 'knowledge-extractor',
    version: '0.1.0',
  });

  server.tool(
    'prepare_interview',
    'Scan a folder (code or docs) and generate a structured interview plan with questions for each topic. Returns a session_id to use with conduct_interview.',
    {
      source_path: z.string().describe('Absolute path to the folder to scan (code, docs, mixed)'),
      source_type: z.enum(['code', 'docs', 'mixed', 'auto']).optional().describe('Source type (default: auto)'),
      foundation_docs: z.array(z.string()).optional().describe('Paths to glossary/context files to load before generating questions'),
      output_path: z.string().describe('Absolute path where generated docs will be written'),
      focus_areas: z.array(z.string()).optional().describe('Specific topics or keywords to prioritize'),
    } as any,
    async (input) => prepareInterview(input),
  );

  server.tool(
    'conduct_interview',
    'Run a structured interview session with an SME about the scanned content. Asks prepared questions topic by topic. Optionally drafts documentation in real-time.',
    {
      session_id: z.string().describe('Session ID returned by prepare_interview'),
      answer: z.string().optional().describe('SME answer to the current question. Omit to start or resume a topic.'),
      topic: z.string().optional().describe('Specific topic name to cover. Omit to start from the first pending topic'),
      auto_draft: z.boolean().optional().describe('Generate markdown docs in real-time during interview (default: true)'),
      read_back: z.boolean().optional().describe('Read drafted sections back to SME for confirmation (default: true)'),
    } as any,
    async (input) => conductInterview(input),
  );

  server.tool(
    'generate_documentation',
    'Generate final markdown documentation from the interview transcript. Applies the appropriate template (WHY/HOW/RULES/FLOW) per topic.',
    {
      session_id: z.string().describe('Session ID from prepare_interview'),
      topics: z.array(z.string()).optional().describe('Specific topic names to regenerate. Omit to generate all'),
      template: z.enum(['WHY', 'HOW', 'RULES']).optional().describe('Override the auto-selected template'),
      include_code_refs: z.boolean().optional().describe('Include code file citations in generated docs (default: true)'),
    } as any,
    async (input) => generateDocumentation(input),
  );

  server.tool(
    'review_documentation',
    'Review a generated doc with the SME. Approve it as-is or provide feedback to trigger a re-interview for that topic.',
    {
      session_id: z.string().describe('Session ID from prepare_interview'),
      doc_path: z.string().describe('Absolute path to the specific doc file to review'),
      feedback: z.string().optional().describe('SME feedback on what to correct. Omit to approve as-is'),
    } as any,
    async (input) => reviewDocumentation(input),
  );

  return server;
}
