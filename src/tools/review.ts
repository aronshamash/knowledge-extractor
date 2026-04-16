import fs from 'fs';
import type { ReviewDocumentationInput } from './definitions.js';

export async function reviewDocumentation(input: ReviewDocumentationInput): Promise<{ content: Array<{ type: 'text'; text: string }> }> {
  const { session_id, doc_path, feedback } = input;

  if (!fs.existsSync(doc_path)) {
    throw new Error(`Document not found: ${doc_path}`);
  }

  const currentContent = fs.readFileSync(doc_path, 'utf-8');

  if (!feedback) {
    // No feedback = approve as-is
    const approvalNote = `\n\n<!-- Approved: ${new Date().toISOString()} -->`;
    fs.writeFileSync(doc_path, currentContent + approvalNote);

    return {
      content: [{
        type: 'text',
        text: `Document approved: ${doc_path}\n\nNo further changes needed for this topic.`,
      }],
    };
  }

  // Feedback provided — append it as a review comment for Phase 2 AI rewrite
  const reviewBlock = `\n\n---\n**Review Feedback (${new Date().toISOString()}):**\n${feedback}\n\n*[TODO: Re-run generate_documentation for this topic after conducting a follow-up interview to address the feedback above]*`;
  fs.writeFileSync(doc_path, currentContent + reviewBlock);

  return {
    content: [{
      type: 'text',
      text: [
        `Feedback recorded for: ${doc_path}`,
        ``,
        `**Next step:** Run \`conduct_interview\` with the relevant topic name to cover the gaps, then re-run \`generate_documentation\` for that topic.`,
        ``,
        `Feedback summary: "${feedback.slice(0, 200)}${feedback.length > 200 ? '...' : ''}"`,
      ].join('\n'),
    }],
  };
}
