import type { DocumentTemplate } from './InterviewSession.js';

export interface DocumentationOutput {
  sessionId: string;
  topicId: string;
  topicName: string;
  template: DocumentTemplate;
  outputPath: string;
  content: string;
  approved: boolean;
  generatedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export interface SessionIndex {
  sessionId: string;
  sourcePath: string;
  generatedAt: string;
  documents: Array<{
    topicName: string;
    file: string;
    template: DocumentTemplate;
    approved: boolean;
  }>;
}
