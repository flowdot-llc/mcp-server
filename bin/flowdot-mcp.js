#!/usr/bin/env node
/**
 * FlowDot MCP Server CLI
 *
 * This is the entry point when running via npx @flowdot.ai/mcp-server
 */

// `flowdot-mcp update [--check]`: verified post-quantum update (Docs/POST_QUANTUM.md row M).
if (process.argv[2] === 'update') {
  import('../dist/update.js')
    .then((m) => m.runUpdate(process.argv.slice(3)))
    .then((code) => { process.exitCode = code; })
    .catch((error) => { console.error('Update failed:', error.message); process.exit(1); });
} else {
  import('../dist/index.js').catch((error) => {
    console.error('Failed to start FlowDot MCP Server:', error.message);
    console.error('');
    console.error('If you see module errors, make sure the package is built:');
    console.error('  cd packages/mcp-server && npm run build');
    console.error('');
    process.exit(1);
  });
}
