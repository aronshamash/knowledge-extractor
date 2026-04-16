/**
 * Local dev harness — runs prepare_interview against a local path without MCP transport.
 * Usage: node --import tsx test-agent.ts
 */
import path from 'path';
import os from 'os';
import { prepareInterview } from './src/tools/prepare.js';

const SOURCE_PATH = process.argv[2] ?? path.join(os.homedir(), 'dev-workspace', 'knowledge-extractor', 'src');
const OUTPUT_PATH = process.argv[3] ?? path.join(os.tmpdir(), 'knowledge-extractor-test');

async function main() {
  console.log('knowledge-extractor test harness');
  console.log(`Source: ${SOURCE_PATH}`);
  console.log(`Output: ${OUTPUT_PATH}`);
  console.log('');

  console.log('=== prepare_interview ===');
  const result = await prepareInterview({
    source_path: SOURCE_PATH,
    source_type: 'auto',
    output_path: OUTPUT_PATH,
    foundation_docs: [],
    focus_areas: [],
  });

  console.log(result.content[0].text);
  console.log('');
  console.log(`Session file written to: ${OUTPUT_PATH}/`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
