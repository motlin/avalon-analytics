#!/usr/bin/env npx tsx
/**
 * Ingest new games from Firestore into D1 database.
 *
 * Usage:
 *   npx tsx src/scripts/ingest-firestore.ts [--local] [--dry-run] [--limit N] [--batch-size N]
 *
 * Options:
 *   --local       Use local D1 database instead of remote (default: remote)
 *   --dry-run     Show what would be done without executing
 *   --limit N     Limit number of games to fetch from each server's Firestore
 *   --batch-size N  Number of games per SQL batch (default: 1000)
 *
 * This script fetches games from every server's Firestore project that
 * aren't yet in D1 and inserts them via wrangler d1 execute. Agent test games
 * are skipped.
 */

import {execSync} from 'child_process';
import * as fs from 'fs';
import {z} from 'zod';
import {type GameServerId, isGameServerId} from '../app/models/gameServer';
import {convertDocumentToObject, FirestoreListResponseSchema} from '../app/services/firestore-document';
import {isAgentTestGame} from './agent-test-games';
import {buildInsertSQL} from './game-sql';

const DATABASE_NAME = 'avalon-analytics-juicy-tyrannosaurus';
const DEFAULT_BATCH_SIZE = 1000;

let interrupted = false;
process.on('SIGINT', () =>
{
	console.log('\nInterrupted by user, exiting...');
	interrupted = true;
	process.exit(1);
});

// Firebase web API keys are public: they ship in each site's client bundle.
const FIREBASE_API_KEYS: Record<GameServerId, string> =
{
	'georgyo-avalon': 'AIzaSyCwhCvO8NbTusBaHmHHnNT7yC0_11UL2RI',
	'avalon-cool': 'AIzaSyARX8d_fjzy7_wd4JUdFuOyxA9EwTICodc',
};
const SERVERS = Object.keys(FIREBASE_API_KEYS).filter(isGameServerId);

interface Args
{
	dryRun: boolean;
	limit: number | null;
	batchSize: number;
	local: boolean;
}

function parseArgs(): Args
{
	const args = process.argv.slice(2);
	const result: Args =
	{
		dryRun: false,
		limit: null,
		batchSize: DEFAULT_BATCH_SIZE,
		local: false,
	};

	for (let index = 0; index < args.length; index++)
	{
		if (args[index] === '--dry-run')
		{
			result.dryRun = true;
		}
		else if (args[index] === '--local')
		{
			result.local = true;
		}
		else if (args[index] === '--limit' && args[index + 1])
		{
			result.limit = parseInt(args[index + 1], 10);
			index++;
		}
		else if (args[index] === '--batch-size' && args[index + 1])
		{
			result.batchSize = parseInt(args[index + 1], 10);
			index++;
		}
	}

	return result;
}

function getExistingGameIds(local: boolean): Set<string>
{
	const target = local ? 'local' : 'remote';
	console.log(`Fetching existing game IDs from D1 (${target})...`);

	const sql = 'SELECT firebaseKey FROM RawGameData';
	const tempFile = `/tmp/avalon-query-${Date.now()}.sql`;
	fs.writeFileSync(tempFile, sql);

	const locationFlag = local ? '--local' : '--remote';
	const output = execSync(
		`npx wrangler d1 execute ${DATABASE_NAME} ${locationFlag} --yes --file="${tempFile}" --json`,
		{
			encoding: 'utf-8',
		},
	);

	fs.unlinkSync(tempFile);

	const QueryResultSchema = z.array(
		z.object(
			{
				results: z.array(
					z.object(
						{
							firebaseKey: z.string(),
						},
					),
				),
			},
		),
	);

	const parsed = QueryResultSchema.parse(JSON.parse(output));
	const existingIds = new Set<string>();
	for (const result of parsed)
	{
		for (const row of result.results)
		{
			existingIds.add(row.firebaseKey);
		}
	}

	console.log(`Found ${existingIds.size} existing games in D1`);
	return existingIds;
}

async function fetchFirestorePage(
	url: string,
	server: GameServerId,
): Promise<z.infer<typeof FirestoreListResponseSchema>>
{
	const response = await fetch(url);
	if (!response.ok)
	{
		const errorText = await response.text();
		throw new Error(`Firestore API error ${response.status} (${server}): ${errorText}`);
	}

	return FirestoreListResponseSchema.parse(await response.json());
}

async function fetchGamesFromFirestore(server: GameServerId, limit: number | null): Promise<Record<string, unknown>[]>
{
	const baseUrl = `https://firestore.googleapis.com/v1/projects/${server}/databases/(default)/documents`;
	const games: Record<string, unknown>[] = [];
	let pageToken: string | undefined;
	const pageSize = 100;

	console.log(`Fetching games from Firestore (${server})...`);

	while (true)
	{
		let url = `${baseUrl}/logs?pageSize=${pageSize}&orderBy=timeCreated desc&key=${FIREBASE_API_KEYS[server]}`;
		if (pageToken)
		{
			url += `&pageToken=${encodeURIComponent(pageToken)}`;
		}

		// oxlint-disable-next-line no-await-in-loop -- each page's URL needs the nextPageToken from the page before it
		const data = await fetchFirestorePage(url, server);

		if (data.documents)
		{
			for (const doc of data.documents)
			{
				games.push(convertDocumentToObject(doc));
				if (limit !== null && games.length >= limit)
				{
					console.log(`Fetched ${games.length} games from ${server} (limit reached)`);
					return games;
				}
			}
		}

		console.log(`Fetched ${games.length} games so far...`);

		if (!data.nextPageToken)
		{
			break;
		}
		pageToken = data.nextPageToken;
	}

	console.log(`Fetched ${games.length} total games from ${server}`);
	return games;
}

function executeSQLBatch(statements: string[], dryRun: boolean, local: boolean): void
{
	const sql = statements.join('\n');

	if (dryRun)
	{
		console.log('Would execute SQL:');
		console.log(sql.substring(0, 500) + (sql.length > 500 ? '...' : ''));
		return;
	}

	const tempFile = `/tmp/avalon-ingest-${Date.now()}.sql`;
	fs.writeFileSync(tempFile, sql);

	const locationFlag = local ? '--local' : '--remote';
	try
	{
		execSync(
			`npx wrangler d1 execute ${DATABASE_NAME} ${locationFlag} --yes --file="${tempFile}"`,
			{
				stdio: 'inherit',
			},
		);
	}
	catch (error)
	{
		fs.unlinkSync(tempFile);
		if (error && typeof error === 'object' && 'signal' in error && error.signal === 'SIGINT')
		{
			console.log('\nInterrupted by user, exiting...');
			process.exit(1);
		}
		throw error;
	}
	fs.unlinkSync(tempFile);
}

const TimestampSchema = z.object(
	{
		_seconds: z.number(),
		_nanoseconds: z.number().optional(),
	},
);

function extractTimeCreated(game: Record<string, unknown>): Date
{
	const timeCreated = TimestampSchema.safeParse(game.timeCreated);
	if (timeCreated.success)
	{
		const {_seconds: seconds, _nanoseconds: nanoseconds = 0} = timeCreated.data;
		return new Date(seconds * 1000 + nanoseconds / 1000000);
	}
	return new Date();
}

async function main()
{
	const args = parseArgs();
	const target = args.local ? 'local' : 'remote';
	console.log(`Ingest games from Firestore to D1 (${target})`);
	console.log(
		`Options: dryRun=${args.dryRun}, limit=${args.limit ?? 'none'}, batchSize=${args.batchSize}, local=${args.local}`,
	);

	const existingIds = getExistingGameIds(args.local);
	const newGames: Array<
	{
		server: GameServerId;
		firebaseKey: string;
		game: Record<string, unknown>;
	}> = [];
	let skippedTestGames = 0;
	for (const server of SERVERS)
	{
		// oxlint-disable-next-line no-await-in-loop -- servers are fetched one at a time so each server's progress log stays together
		const firestoreGames = await fetchGamesFromFirestore(server, args.limit);
		for (const game of firestoreGames)
		{
			const firebaseKey = z.string().parse(game.id);
			if (existingIds.has(firebaseKey))
			{
				continue;
			}
			if (isAgentTestGame(game))
			{
				skippedTestGames++;
				continue;
			}
			newGames.push(
				{
					server,
					firebaseKey,
					game,
				},
			);
		}
	}

	console.log(`Found ${newGames.length} new games to ingest (${skippedTestGames} agent test games skipped)`);

	if (newGames.length === 0)
	{
		console.log('No new games to ingest');
		return;
	}

	let successCount = 0;
	let errorCount = 0;
	const statements: string[] = [];

	for (let index = 0; index < newGames.length; index++)
	{
		if (interrupted) break;

		const {server, firebaseKey, game} = newGames[index];
		statements.push(
			...buildInsertSQL(
				{
					server,
					firebaseKey,
					gameJson: game,
					createdAt: extractTimeCreated(game),
				},
			),
		);
		successCount++;

		if (statements.length >= args.batchSize)
		{
			console.log(`Executing batch ${Math.floor(index / args.batchSize) + 1} (${successCount} games so far)...`);
			executeSQLBatch(statements, args.dryRun, args.local);
			statements.length = 0;
		}
	}

	if (statements.length > 0)
	{
		console.log(`Executing final batch (${statements.length} games)...`);
		executeSQLBatch(statements, args.dryRun, args.local);
	}

	console.log(`\nIngestion complete:`);
	console.log(`  Success: ${successCount}`);
	console.log(`  Errors: ${errorCount}`);
}

main().catch(console.error);
