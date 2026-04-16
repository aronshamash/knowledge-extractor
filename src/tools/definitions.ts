import { z } from 'zod';

export const PrepareInterviewSchema = z.object({
  source_path: z.string().describe('Absolute path to the folder to scan (code, docs, mixed)'),
  source_type: z.enum(['code', 'docs', 'mixed', 'auto']).default('auto'),
  foundation_docs: z.array(z.string()).optional().describe('Paths to glossary/context files to load before generating questions'),
  output_path: z.string().describe('Absolute path where generated docs will be written'),
  focus_areas: z.array(z.string()).optional().describe('Specific topics or keywords to prioritize'),
});

export const ConductInterviewSchema = z.object({
  session_id: z.string().describe('Session ID returned by prepare_interview'),
  answer: z.string().optional().describe('SME answer to the current question. Omit to start or resume a topic.'),
  topic: z.string().optional().describe('Specific topic name to cover. Omit to start from the first pending topic'),
  auto_draft: z.boolean().default(true).describe('Generate markdown docs in real-time during interview'),
  read_back: z.boolean().default(true).describe('Read drafted sections back to SME for confirmation'),
});

export const GenerateDocumentationSchema = z.object({
  session_id: z.string().describe('Session ID from prepare_interview'),
  topics: z.array(z.string()).optional().describe('Specific topic names to regenerate. Omit to generate all'),
  template: z.enum(['WHY', 'HOW', 'RULES', 'FLOW']).optional().describe('Override the auto-selected template'),
  include_code_refs: z.boolean().default(true).describe('Include code file citations in generated docs'),
});

export const ReviewDocumentationSchema = z.object({
  session_id: z.string().describe('Session ID from prepare_interview'),
  doc_path: z.string().describe('Absolute path to the specific doc file to review'),
  feedback: z.string().optional().describe('SME feedback on what to correct. Omit to approve as-is'),
});

export type PrepareInterviewInput = z.infer<typeof PrepareInterviewSchema>;
export type ConductInterviewInput = z.infer<typeof ConductInterviewSchema>;
export type GenerateDocumentationInput = z.infer<typeof GenerateDocumentationSchema>;
export type ReviewDocumentationInput = z.infer<typeof ReviewDocumentationSchema>;
