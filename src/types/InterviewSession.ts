export type SourceType = 'code' | 'docs' | 'mixed' | 'auto';
export type DocumentTemplate = 'WHY' | 'HOW' | 'RULES' | 'FLOW';
export type SessionStatus = 'prepared' | 'in_progress' | 'completed' | 'reviewed';
export type TopicStatus = 'pending' | 'in_progress' | 'drafted' | 'approved';

export interface CodeContext {
  file: string;        // relative path from sourcePath
  startLine: number;
  endLine: number;
  snippet: string;     // pre-extracted code text
  language: string;    // 'typescript' | 'javascript' | 'python' | 'text' etc.
}

export interface Question {
  id: string;
  text: string;
  relatedFiles?: string[];
  followUps?: string[];
  answered: boolean;
  answer?: string;
  codeContext?: CodeContext;
}

export interface Topic {
  id: string;
  name: string;
  estimatedMinutes: number;
  relatedFiles: string[];
  questions: Question[];
  status: TopicStatus;
  suggestedTemplate: DocumentTemplate;
  outputFile?: string;
}

export interface InterviewSession {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: SessionStatus;
  sourcePath: string;
  sourceType: SourceType;
  outputPath: string;
  foundationDocs: string[];
  focusAreas: string[];
  topics: Topic[];
  transcript: TranscriptEntry[];
}

export interface TranscriptEntry {
  topicId: string;
  questionId?: string;
  role: 'agent' | 'sme';
  content: string;
  timestamp: string;
}
