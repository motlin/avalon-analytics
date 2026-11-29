#!/usr/bin/env npx tsx
/**
 * Fail the build when the worker would serve a client script tag that still
 * points at source.
 *
 * rwsdk rewrites `import("/src/client.tsx")` in Document.tsx to the hashed
 * client asset and adds the CSP nonce. When that rewrite silently does not
 * happen (for example an rwsdk release that does not support the installed
 * Vite), the page still renders but never hydrates, so every client component
 * is dead in production.
 *
 * Usage: npx tsx src/scripts/verify-build.ts [path/to/worker/index.js]
 */

import * as fs from 'fs';

const workerPath = process.argv[2] ?? 'dist/worker/index.js';
const worker = fs.readFileSync(workerPath, 'utf-8');

const unresolvedImport = worker.match(/import\(\\?["'`]\/src\/[^"'`\\]+/);
if (unresolvedImport)
{
	console.error(
		`${workerPath} still contains ${unresolvedImport[0]}...), so the client bundle would 404 and the page would not hydrate.`,
	);
	console.error(
		'rwsdk did not rewrite the script tag in Document.tsx; check that rwsdk supports the installed Vite.',
	);
	process.exit(1);
}

console.log(`${workerPath}: client script tag points at a built asset.`);
