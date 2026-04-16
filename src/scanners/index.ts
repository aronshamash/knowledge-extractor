import type { Topic, SourceType } from '../types/InterviewSession.js';

export interface ScanResult {
  fileCount: number;
  files: ScannedFile[];
  topics: Topic[];
  estimatedTotalMinutes: number;
}

export interface ScannedFile {
  path: string;
  type: 'typescript' | 'javascript' | 'markdown' | 'text' | 'other';
  sizeBytes: number;
  summary?: string;
}

export interface ContentScanner {
  scan(sourcePath: string, focusAreas?: string[], foundationContext?: string): Promise<ScanResult>;
}

export function createScanner(sourceType: SourceType, resolvedType?: string): ContentScanner {
  const effectiveType = sourceType === 'auto' ? (resolvedType ?? 'mixed') : sourceType;

  if (effectiveType === 'code') {
    const { CodeScanner } = require('./codeScanner');
    return new CodeScanner();
  }
  if (effectiveType === 'docs') {
    const { MarkdownScanner } = require('./markdownScanner');
    return new MarkdownScanner();
  }
  const { GenericScanner } = require('./genericScanner');
  return new GenericScanner();
}
