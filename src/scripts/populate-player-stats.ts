#!/usr/bin/env npx tsx
/**
 * Populate statistics tables from existing game data.
 *
 * Usage:
 *   npx tsx src/scripts/populate-player-stats.ts [--local] [--dry-run] [--full] [--resume=N]
 *
 * Options:
 *   --local       Use local D1 database instead of remote (default: remote)
 *   --dry-run     Show what would be done without executing
 *   --full        Force full recomputation instead of incremental update
 *   --resume=N    Resume from batch N, skipping DELETE statements (useful after network failures)
 *
 * By default, this script performs incremental updates - only processing new games
 * since the last run. Use --full to recompute all statistics from scratch.
 *
 * Remote execution reliability:
 *   - Uses retry logic with exponential backoff for failed batches
 *   - Use --resume=N to continue from a specific batch after network failures
 */

import {execSync} from 'child_process';
import * as fs from 'fs';
import {z} from 'zod';

import type {Game} from '../app/models/game';
import {GameSchema} from '../app/models/game';
import type {Alignment} from '../app/models/predicateEvaluator';
import {analyzeGameForAnnotationStats} from '../app/models/gameAnnotationStats';
import {type VotedMission, countProposalVotes} from '../app/models/voteApproval';

const DATABASE_NAME = 'avalon-analytics-juicy-tyrannosaurus';
const BATCH_SIZE = 1000;
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 1000;

interface Args
{
	dryRun: boolean;
	local: boolean;
	full: boolean;
	resumeFromBatch: number | null;
}

// Role normalization
const ROLE_ALIASES: Record<string, string> =
{
	MERLIN: 'MERLIN',
	PERCIVAL: 'PERCIVAL',
	'LOYAL FOLLOWER': 'LOYAL FOLLOWER',
	'LOYAL SERVANT': 'LOYAL FOLLOWER',
	MORDRED: 'MORDRED',
	MORGANA: 'MORGANA',
	OBERON: 'OBERON',
	'EVIL MINION': 'EVIL MINION',
	'MINION OF MORDRED': 'EVIL MINION',
	ASSASSIN: 'ASSASSIN',
};

const EVIL_ROLES = new Set(['MORDRED', 'MORGANA', 'OBERON', 'EVIL MINION', 'ASSASSIN']);
const ALL_ROLES = ['MERLIN', 'PERCIVAL', 'LOYAL FOLLOWER', 'MORDRED', 'MORGANA', 'OBERON', 'EVIL MINION', 'ASSASSIN'];

type OutcomeReason =
	| 'Three successful missions'
	| 'Three failed missions'
	| 'Five rejected proposals'
	| 'Merlin assassinated'
	| 'Failed to assassinate Merlin';

interface RoleStats
{
	games: number;
	wins: number;
	losses: number;
	threeMissionFails: number;
	threeMissionSuccesses: number;
	fiveRejectedProposals: number;
	merlinAssassinated: number;
	wasAssassinated: number;
}

interface YearlyStats
{
	games: number;
	wins: number;
	goodGames: number;
	goodWins: number;
	evilGames: number;
	evilWins: number;
}

interface LossReasons
{
	threeMissionFails: number;
	threeMissionSuccessEvil: number;
	fiveRejectedProposals: number;
	merlinAssassinated: number;
}

interface MerlinStats
{
	gamesPlayed: number;
	wins: number;
	timesAssassinated: number;
	survivedAssassination: number;
}

interface AssassinStats
{
	gamesPlayed: number;
	wins: number;
	successfulAssassinations: number;
	failedAssassinations: number;
}

interface FullStats
{
	name: string;
	isMapped: boolean;
	gamesPlayed: number;
	wins: number;
	goodGames: number;
	goodWins: number;
	evilGames: number;
	evilWins: number;
	proposalVotes: number;
	proposalApprovals: number;
	roleStats: Map<string, RoleStats>;
	yearlyStats: Map<number, YearlyStats>;
	lossReasons: LossReasons;
	merlinStats: MerlinStats;
	assassinStats: AssassinStats;
	evilTeammateStats: AssassinStats;
}

const GamePlayerSchema = z.object(
	{
		name: z.string(),
		uid: z.string(),
	},
);

type GamePlayer = z.infer<typeof GamePlayerSchema>;

// ============================================================================
// Annotation Stats Accumulator Types
// ============================================================================

interface AlignmentBreakdown
{
	fires: number;
	opportunities: number;
}

interface RoleBreakdown
{
	fires: number;
	opportunities: number;
}

interface GameInstance
{
	firebaseKey: string;
	fired: boolean;
	role: string;
	missionNumber?: number;
	proposalNumber?: number;
}

interface PredicateAnnotationStats
{
	fires: number;
	opportunities: number;
	byAlignment: Map<Alignment, AlignmentBreakdown>;
	byRole: Map<string, RoleBreakdown>;
	gameInstances: GameInstance[];
}

/**
 * Accumulates annotation stats for a single person across all predicates.
 * Map structure: predicateName -> PredicateAnnotationStats
 */
type PersonAnnotationStatsAccumulator = Map<string, PredicateAnnotationStats>;

const GameOutcomeSchema = z.object(
	{
		/** 'GOOD_WIN' or 'EVIL_WIN' */
		state: z.string(),
		roles: z
			.array(
				z.object(
					{
						name: z.string(),
						role: z.string(),
						assassin: z.boolean().optional(),
					},
				),
			)
			.optional(),
		reason: z.string().optional(),
		message: z.string().optional(),
		assassinated: z.string().nullable().optional(),
	},
);

type GameOutcome = z.infer<typeof GameOutcomeSchema>;

/** The parts of a stored game's JSON that player statistics need. */
const GameJsonSchema = z.object(
	{
		players: z.array(GamePlayerSchema),
		outcome: GameOutcomeSchema.optional(),
		missions: z.array(
			z.object(
				{
					proposals: z.array(
						z.object(
							{
								votes: z.array(z.string()),
								state: z.string(),
							},
						),
					),
				},
			),
		),
	},
);

const RawGameRowSchema = z.object(
	{
		firebaseKey: z.string(),
		gameJson: z.string(),
		createdAt: z.string(),
	},
);

const RawGameKeyAndJsonRowSchema = RawGameRowSchema.omit(
	{
		createdAt: true,
	},
);

const CountRowSchema = z.object(
	{
		count: z.number(),
	},
);

const FirebaseKeyRowSchema = RawGameRowSchema.pick(
	{
		firebaseKey: true,
	},
);

interface GameData
{
	id: string;
	players: GamePlayer[];
	outcome?: GameOutcome;
	missions: VotedMission[];
	timeCreated: Date;
}

/** The game a RawGameData row holds, or null when its JSON is not a usable game. */
function parseGameData(raw: z.infer<typeof RawGameRowSchema>): GameData | null
{
	let gameJson: unknown;
	try
	{
		gameJson = JSON.parse(raw.gameJson);
	}
	catch
	{
		return null;
	}

	const parsed = GameJsonSchema.safeParse(gameJson);
	if (!parsed.success)
	{
		return null;
	}

	return {
		id: raw.firebaseKey,
		players: parsed.data.players,
		outcome: parsed.data.outcome,
		missions: parsed.data.missions,
		timeCreated: new Date(raw.createdAt),
	};
}

function normalizeRole(role: string | undefined): string | null
{
	if (!role) return null;
	const upperRole = role.toUpperCase();
	return ROLE_ALIASES[upperRole] ?? null;
}

function isEvilRole(role: string | null): boolean
{
	return role !== null && EVIL_ROLES.has(role);
}

function getOutcomeReason(outcome: GameOutcome): OutcomeReason | null
{
	const reason = outcome.reason ?? outcome.message;
	if (!reason) return null;

	const reasonMap: Record<string, OutcomeReason> =
	{
		'Three successful missions': 'Three successful missions',
		'Three failed missions': 'Three failed missions',
		'Five rejected proposals': 'Five rejected proposals',
		'Merlin assassinated': 'Merlin assassinated',
		'Failed to assassinate Merlin': 'Failed to assassinate Merlin',
	};

	return reasonMap[reason] ?? null;
}

/**
 * Normalize game data to handle schema evolution.
 *
 * Old schema: role="ASSASSIN" without assassin boolean
 * New schema: role="EVIL MINION" with assassin=true
 *
 * This function normalizes assassins to role="ASSASSIN" so all
 * downstream code can simply check the role.
 */
function normalizeGameData(game: GameData): GameData
{
	if (!game.outcome?.roles)
	{
		return game;
	}

	const normalizedRoles = game.outcome.roles.map((roleData) =>
	{
		const {assassin, ...rest} = roleData;
		if (assassin === true || normalizeRole(roleData.role) === 'ASSASSIN')
		{
			return {
				...rest,
				role: 'ASSASSIN',
			};
		}
		return rest;
	});

	return {
		...game,
		outcome:
		{
			...game.outcome,
			roles: normalizedRoles,
		},
	};
}

function createEmptyStats(name: string, isMapped: boolean): FullStats
{
	return {
		name,
		isMapped,
		gamesPlayed: 0,
		wins: 0,
		goodGames: 0,
		goodWins: 0,
		evilGames: 0,
		evilWins: 0,
		proposalVotes: 0,
		proposalApprovals: 0,
		roleStats: new Map(),
		yearlyStats: new Map(),
		lossReasons:
		{
			threeMissionFails: 0,
			threeMissionSuccessEvil: 0,
			fiveRejectedProposals: 0,
			merlinAssassinated: 0,
		},
		merlinStats:
		{
			gamesPlayed: 0,
			wins: 0,
			timesAssassinated: 0,
			survivedAssassination: 0,
		},
		assassinStats:
		{
			gamesPlayed: 0,
			wins: 0,
			successfulAssassinations: 0,
			failedAssassinations: 0,
		},
		evilTeammateStats:
		{
			gamesPlayed: 0,
			wins: 0,
			successfulAssassinations: 0,
			failedAssassinations: 0,
		},
	};
}

function createEmptyRoleStats(): RoleStats
{
	return {
		games: 0,
		wins: 0,
		losses: 0,
		threeMissionFails: 0,
		threeMissionSuccesses: 0,
		fiveRejectedProposals: 0,
		merlinAssassinated: 0,
		wasAssassinated: 0,
	};
}

function createEmptyYearlyStats(): YearlyStats
{
	return {
		games: 0,
		wins: 0,
		goodGames: 0,
		goodWins: 0,
		evilGames: 0,
		evilWins: 0,
	};
}

function parseArgs(): Args
{
	const args = process.argv.slice(2);
	const result: Args =
	{
		dryRun: false,
		local: false,
		full: false,
		resumeFromBatch: null,
	};

	for (const arg of args)
	{
		if (arg === '--dry-run')
		{
			result.dryRun = true;
		}
		else if (arg === '--local')
		{
			result.local = true;
		}
		else if (arg === '--full')
		{
			result.full = true;
		}
		else if (arg.startsWith('--resume='))
		{
			const batchNumber = parseInt(arg.substring('--resume='.length), 10);
			if (isNaN(batchNumber) || batchNumber < 1)
			{
				throw new Error(`Invalid --resume value: ${arg}. Must be a positive integer.`);
			}
			result.resumeFromBatch = batchNumber;
		}
	}

	return result;
}

async function sleep(milliseconds: number): Promise<void>
{
	return new Promise((resolve) =>
	{
		setTimeout(resolve, milliseconds);
	});
}

function escapeSQL(str: string): string
{
	return str.replace(/'/g, "''");
}

function applyMigrations(local: boolean): void
{
	const locationFlag = local ? '--local' : '--remote';
	console.log(`🔄 Applying pending migrations (${local ? 'local' : 'remote'})...`);

	try
	{
		const output = execSync(
			`npx wrangler d1 migrations apply ${DATABASE_NAME} ${locationFlag}`,
			{
				encoding: 'utf-8',
				stdio: ['pipe', 'pipe', 'pipe'],
			},
		);

		if (output.includes('Migrations to be applied:'))
		{
			console.log(output);
		}
		else
		{
			console.log('✅ No pending migrations');
		}
	}
	catch (error)
	{
		const errorOutput =
			error instanceof Error && 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
		if (errorOutput.includes('No migrations to apply'))
		{
			console.log('✅ No pending migrations');
		}
		else
		{
			throw error;
		}
	}
}

function executeQuery<T>(sql: string, local: boolean, rowSchema: z.ZodType<T>): T[]
{
	const locationFlag = local ? '--local' : '--remote';

	const escapedSql = sql.replace(/"/g, '\\"');
	const output = execSync(
		`npx wrangler d1 execute ${DATABASE_NAME} ${locationFlag} --yes --command "${escapedSql}" --json`,
		{
			encoding: 'utf-8',
			maxBuffer: 100 * 1024 * 1024,
		},
	);

	const jsonMatch = output.match(/\[[\s\S]*\]/);
	if (!jsonMatch)
	{
		throw new Error(`No JSON found in wrangler output: ${output.substring(0, 200)}`);
	}

	const ResultSchema = z.array(
		z.object(
			{
				results: z.array(rowSchema),
			},
		),
	);

	const parsed = ResultSchema.parse(JSON.parse(jsonMatch[0]));
	return parsed.flatMap((result) => result.results);
}

async function executeSQLBatchWithRetry(
	statements: string[],
	dryRun: boolean,
	local: boolean,
	batchNumber: number,
): Promise<void>
{
	const sql = statements.join('\n');

	if (dryRun)
	{
		console.log('Would execute SQL:');
		console.log(sql.substring(0, 1000) + (sql.length > 1000 ? '...' : ''));
		return;
	}

	const tempFile = `.llm/avalon-stats-${Date.now()}.sql`;
	fs.writeFileSync(tempFile, sql);

	const locationFlag = local ? '--local' : '--remote';
	let lastError: unknown = null;

	for (let attempt = 1; attempt <= MAX_RETRIES; attempt++)
	{
		try
		{
			execSync(
				`npx wrangler d1 execute ${DATABASE_NAME} ${locationFlag} --yes --file="${tempFile}"`,
				{
					stdio: 'inherit',
				},
			);
			fs.unlinkSync(tempFile);
			return;
		}
		catch (error)
		{
			lastError = error;
			if (attempt < MAX_RETRIES)
			{
				const delayMs = INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt - 1);
				console.log(
					`⚠️  Batch ${batchNumber} failed (attempt ${attempt}/${MAX_RETRIES}). Retrying in ${delayMs}ms...`,
				);
				// oxlint-disable-next-line no-await-in-loop -- the backoff delay has to elapse before the next attempt starts
				await sleep(delayMs);
			}
		}
	}

	// Clean up temp file before throwing
	try
	{
		fs.unlinkSync(tempFile);
	}
	catch
	{
		// Ignore cleanup errors
	}

	throw new Error(
		`Batch ${batchNumber} failed after ${MAX_RETRIES} attempts. Use --resume=${batchNumber} to retry from this batch. Error: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
	);
}

function getPersonMappings(local: boolean):
{
	uidToPersonId: Map<string, string>;
	personIdToName: Map<string, string>;
	personIdToUids: Map<string, string[]>;
}
{
	console.log('Fetching person mappings...');

	const PersonUidSchema = z.object(
		{
			uid: z.string(),
			personId: z.string(),
		},
	);
	const PersonSchema = z.object(
		{
			id: z.string(),
			name: z.string(),
		},
	);

	const personUids = executeQuery('SELECT uid, personId FROM PersonUid', local, PersonUidSchema);
	const persons = executeQuery('SELECT id, name FROM Person', local, PersonSchema);

	const personIdToName = new Map<string, string>();
	for (const person of persons)
	{
		personIdToName.set(person.id, person.name);
	}

	const uidToPersonId = new Map<string, string>();
	const personIdToUids = new Map<string, string[]>();

	for (const pu of personUids)
	{
		uidToPersonId.set(pu.uid, pu.personId);

		const uids = personIdToUids.get(pu.personId) ?? [];
		uids.push(pu.uid);
		personIdToUids.set(pu.personId, uids);
	}

	console.log(`Found ${personIdToName.size} people with ${uidToPersonId.size} UIDs`);
	return {
		uidToPersonId,
		personIdToName,
		personIdToUids,
	};
}

function getAllGames(local: boolean): GameData[]
{
	console.log('Fetching all games in batches...');

	const countResult = executeQuery('SELECT COUNT(*) as count FROM RawGameData', local, CountRowSchema);
	const totalCount = countResult[0]?.count ?? 0;
	console.log(`Total games: ${totalCount}`);

	const games: GameData[] = [];
	const batchSize = 500;

	for (let offset = 0; offset < totalCount; offset += batchSize)
	{
		console.log(`Fetching games ${offset + 1}-${Math.min(offset + batchSize, totalCount)}...`);
		const sql = `SELECT firebaseKey, gameJson, createdAt FROM RawGameData LIMIT ${batchSize} OFFSET ${offset}`;
		const rawGames = executeQuery(sql, local, RawGameRowSchema);

		for (const raw of rawGames)
		{
			const game = parseGameData(raw);
			if (game)
			{
				games.push(normalizeGameData(game));
			}
		}
	}

	console.log(`Parsed ${games.length} valid games`);
	return games;
}

function getLastStatsProcessedTime(local: boolean): Date
{
	console.log('Fetching last stats processed time...');

	const StateSchema = z.object(
		{
			lastStatsProcessedTime: z.string().nullable(),
		},
	);

	const result = executeQuery(
		'SELECT lastStatsProcessedTime FROM GameIngestionState WHERE id = 1',
		local,
		StateSchema,
	);

	if (result.length === 0 || !result[0]?.lastStatsProcessedTime)
	{
		console.log('No previous stats processing time found, using Unix epoch');
		return new Date('1970-01-01T00:00:00Z');
	}

	const lastTime = new Date(result[0].lastStatsProcessedTime);
	console.log(`Last stats processed: ${lastTime.toISOString()}`);
	return lastTime;
}

function getGamesSince(local: boolean, since: Date): GameData[]
{
	console.log(`Fetching games since ${since.toISOString()}...`);

	const sinceISO = since.toISOString();
	const countResult = executeQuery(
		`SELECT COUNT(*) as count FROM RawGameData WHERE createdAt > '${sinceISO}'`,
		local,
		CountRowSchema,
	);
	const totalCount = countResult[0]?.count ?? 0;
	console.log(`New games since last run: ${totalCount}`);

	if (totalCount === 0)
	{
		return [];
	}

	const games: GameData[] = [];
	const batchSize = 500;

	for (let offset = 0; offset < totalCount; offset += batchSize)
	{
		console.log(`Fetching games ${offset + 1}-${Math.min(offset + batchSize, totalCount)}...`);
		const sql = `SELECT firebaseKey, gameJson, createdAt FROM RawGameData WHERE createdAt > '${sinceISO}' ORDER BY createdAt ASC LIMIT ${batchSize} OFFSET ${offset}`;
		const rawGames = executeQuery(sql, local, RawGameRowSchema);

		for (const raw of rawGames)
		{
			const game = parseGameData(raw);
			if (game)
			{
				games.push(normalizeGameData(game));
			}
		}
	}

	console.log(`Parsed ${games.length} new valid games`);
	return games;
}

function getAffectedUidsAndPersonIds(
	games: GameData[],
	uidToPersonId: Map<string, string>,
):
{
	affectedUids: Set<string>;
	affectedPersonIds: Set<string>;
}
{
	const affectedUids = new Set<string>();
	const affectedPersonIds = new Set<string>();

	for (const game of games)
	{
		for (const player of game.players)
		{
			affectedUids.add(player.uid);
			const personId = uidToPersonId.get(player.uid);
			if (personId)
			{
				affectedPersonIds.add(personId);
			}
		}
	}

	return {
		affectedUids,
		affectedPersonIds,
	};
}

function processGameForStats(game: GameData, playerUid: string, stats: FullStats): void
{
	if (!game.outcome) return;

	const player = game.players.find((p) => p.uid === playerUid);
	if (!player) return;

	const roleData = game.outcome.roles?.find((r) => r.name === player.name);
	const normalizedRole = normalizeRole(roleData?.role);
	const isEvil = isEvilRole(normalizedRole);
	const playerWon = (isEvil && game.outcome.state === 'EVIL_WIN') || (!isEvil && game.outcome.state === 'GOOD_WIN');
	const outcomeReason = getOutcomeReason(game.outcome);
	const wasAssassinated = game.outcome.assassinated === player.name;
	const year = game.timeCreated.getFullYear();

	// Overall stats
	stats.gamesPlayed++;
	if (playerWon)
	{
		stats.wins++;
	}

	const proposalVoteCounts = countProposalVotes(game.missions, player.name);
	stats.proposalVotes += proposalVoteCounts.proposalVotes;
	stats.proposalApprovals += proposalVoteCounts.proposalApprovals;

	// Alignment stats
	if (isEvil)
	{
		stats.evilGames++;
		if (playerWon)
		{
			stats.evilWins++;
		}
	}
	else
	{
		stats.goodGames++;
		if (playerWon)
		{
			stats.goodWins++;
		}
	}

	if (normalizedRole)
	{
		const roleForStats = normalizedRole;
		let roleStats = stats.roleStats.get(roleForStats);
		if (!roleStats)
		{
			roleStats = createEmptyRoleStats();
			stats.roleStats.set(roleForStats, roleStats);
		}

		roleStats.games++;
		if (playerWon)
		{
			roleStats.wins++;
		}
		else
		{
			roleStats.losses++;
		}

		if (outcomeReason === 'Three failed missions')
		{
			roleStats.threeMissionFails++;
		}
		else if (outcomeReason === 'Three successful missions' || outcomeReason === 'Failed to assassinate Merlin')
		{
			roleStats.threeMissionSuccesses++;
		}
		else if (outcomeReason === 'Five rejected proposals')
		{
			roleStats.fiveRejectedProposals++;
		}
		else if (outcomeReason === 'Merlin assassinated')
		{
			roleStats.merlinAssassinated++;
		}

		if (wasAssassinated)
		{
			roleStats.wasAssassinated++;
		}
	}

	// Yearly stats
	let yearlyStats = stats.yearlyStats.get(year);
	if (!yearlyStats)
	{
		yearlyStats = createEmptyYearlyStats();
		stats.yearlyStats.set(year, yearlyStats);
	}

	yearlyStats.games++;
	if (playerWon) yearlyStats.wins++;
	if (isEvil)
	{
		yearlyStats.evilGames++;
		if (playerWon) yearlyStats.evilWins++;
	}
	else
	{
		yearlyStats.goodGames++;
		if (playerWon) yearlyStats.goodWins++;
	}

	// Loss reasons (only when player lost)
	if (!playerWon)
	{
		if (outcomeReason === 'Three failed missions')
		{
			stats.lossReasons.threeMissionFails++;
		}
		else if (outcomeReason === 'Three successful missions' || outcomeReason === 'Failed to assassinate Merlin')
		{
			stats.lossReasons.threeMissionSuccessEvil++;
		}
		else if (outcomeReason === 'Five rejected proposals')
		{
			stats.lossReasons.fiveRejectedProposals++;
		}
		else if (outcomeReason === 'Merlin assassinated')
		{
			stats.lossReasons.merlinAssassinated++;
		}
	}

	// Merlin stats
	if (normalizedRole === 'MERLIN')
	{
		stats.merlinStats.gamesPlayed++;
		if (playerWon)
		{
			stats.merlinStats.wins++;
			stats.merlinStats.survivedAssassination++;
		}
		else if (wasAssassinated)
		{
			stats.merlinStats.timesAssassinated++;
		}
	}

	if (normalizedRole === 'ASSASSIN')
	{
		stats.assassinStats.gamesPlayed++;
		if (playerWon)
		{
			stats.assassinStats.wins++;
		}
		if (outcomeReason === 'Merlin assassinated')
		{
			stats.assassinStats.successfulAssassinations++;
		}
		else if (
			game.outcome.state === 'GOOD_WIN' &&
			game.outcome.assassinated &&
			outcomeReason === 'Three successful missions'
		)
		{
			stats.assassinStats.failedAssassinations++;
		}
	}
	else if (isEvil)
	{
		stats.evilTeammateStats.gamesPlayed++;
		if (playerWon)
		{
			stats.evilTeammateStats.wins++;
		}
		if (outcomeReason === 'Merlin assassinated')
		{
			stats.evilTeammateStats.successfulAssassinations++;
		}
		else if (
			game.outcome.state === 'GOOD_WIN' &&
			game.outcome.assassinated &&
			outcomeReason === 'Three successful missions'
		)
		{
			stats.evilTeammateStats.failedAssassinations++;
		}
	}
}

function calculatePlayerStats(games: GameData[], uidToPersonId: Map<string, string>): Map<string, FullStats>
{
	const statsMap = new Map<string, FullStats>();

	// Index games by UID for faster lookup
	const gamesByUid = new Map<string, GameData[]>();
	for (const game of games)
	{
		for (const player of game.players)
		{
			const uid = player.uid;
			const playerGames = gamesByUid.get(uid) ?? [];
			playerGames.push(game);
			gamesByUid.set(uid, playerGames);
		}
	}

	// Calculate stats for each UID
	for (const [uid, playerGames] of gamesByUid)
	{
		const isMapped = uidToPersonId.has(uid);
		const firstName = playerGames[0]?.players.find((p) => p.uid === uid)?.name ?? uid;
		const stats = createEmptyStats(firstName, isMapped);

		for (const game of playerGames)
		{
			processGameForStats(game, uid, stats);
		}

		statsMap.set(uid, stats);
	}

	return statsMap;
}

function calculatePersonStats(
	games: GameData[],
	personIdToUids: Map<string, string[]>,
	personIdToName: Map<string, string>,
): Map<string, FullStats>
{
	const statsMap = new Map<string, FullStats>();

	// Index games by UID for faster lookup
	const gamesByUid = new Map<string, GameData[]>();
	for (const game of games)
	{
		for (const player of game.players)
		{
			const uid = player.uid;
			const playerGames = gamesByUid.get(uid) ?? [];
			playerGames.push(game);
			gamesByUid.set(uid, playerGames);
		}
	}

	// Calculate stats for each person (aggregating all their UIDs)
	for (const [personId, uids] of personIdToUids)
	{
		const name = personIdToName.get(personId) ?? personId;
		const stats = createEmptyStats(name, true);

		// Collect all unique games for this person
		const seenGames = new Set<string>();

		for (const uid of uids)
		{
			const playerGames = gamesByUid.get(uid) ?? [];
			for (const game of playerGames)
			{
				if (seenGames.has(game.id)) continue;
				seenGames.add(game.id);
				processGameForStats(game, uid, stats);
			}
		}

		statsMap.set(personId, stats);
	}

	return statsMap;
}

// ============================================================================
// Annotation Stats Processing
// ============================================================================

function createEmptyPredicateAnnotationStats(): PredicateAnnotationStats
{
	return {
		fires: 0,
		opportunities: 0,
		byAlignment: new Map(),
		byRole: new Map(),
		gameInstances: [],
	};
}

/**
 * Parse raw game JSON into a Game object that can be used with analyzeGameForAnnotationStats.
 * Returns null if parsing fails or game is incomplete (no missions).
 */
function parseGameForAnnotations(gameId: string, gameJson: string): Game | null
{
	try
	{
		// Stored game JSON may lack the id; the firebaseKey is the id.
		const result = GameSchema.safeParse(
			{
				...z.record(z.string(), z.unknown()).parse(JSON.parse(gameJson)),
				id: gameId,
			},
		);
		if (!result.success)
		{
			return null;
		}
		// Skip games without missions
		if (result.data.missions.length === 0)
		{
			return null;
		}
		return result.data;
	}
	catch
	{
		return null;
	}
}

/**
 * Calculate annotation stats for each person by aggregating stats across all their UIDs.
 * Only processes games for mapped people (those with personIds).
 */
function calculatePersonAnnotationStats(
	rawGames: Array<
	{
		firebaseKey: string;
		gameJson: string;
	}>,
	personIdToUids: Map<string, string[]>,
	uidToPersonId: Map<string, string>,
): Map<string, PersonAnnotationStatsAccumulator>
{
	const personStats = new Map<string, PersonAnnotationStatsAccumulator>();

	// Initialize accumulators for each person
	for (const personId of personIdToUids.keys())
	{
		personStats.set(personId, new Map());
	}

	// Process each game
	for (const rawGame of rawGames)
	{
		const game = parseGameForAnnotations(rawGame.firebaseKey, rawGame.gameJson);
		if (!game) continue;

		// Analyze the game for annotation stats
		const gameStats = analyzeGameForAnnotationStats(game);

		// Aggregate by person (map UID -> personId)
		for (const [predicateName, playerMap] of gameStats)
		{
			for (const [playerUid, stats] of playerMap)
			{
				// Look up personId for this UID
				const personId = uidToPersonId.get(playerUid);
				if (!personId) continue;

				// Get or create the person's accumulator
				let personAccumulator = personStats.get(personId);
				if (!personAccumulator)
				{
					personAccumulator = new Map();
					personStats.set(personId, personAccumulator);
				}

				// Get or create the predicate stats
				let predicateStats = personAccumulator.get(predicateName);
				if (!predicateStats)
				{
					predicateStats = createEmptyPredicateAnnotationStats();
					personAccumulator.set(predicateName, predicateStats);
				}

				// Accumulate overall stats
				predicateStats.fires += stats.fires;
				predicateStats.opportunities += stats.opportunities;

				// Track game instance (only if there are opportunities)
				if (stats.opportunities > 0)
				{
					predicateStats.gameInstances.push(
						{
							firebaseKey: rawGame.firebaseKey,
							fired: stats.fires > 0,
							// An empty role name counts as unknown too.
							role: stats.role === undefined || stats.role === '' ? 'unknown' : stats.role,
						},
					);
				}

				// Accumulate by alignment
				if (stats.alignment !== 'unknown')
				{
					let alignmentStats = predicateStats.byAlignment.get(stats.alignment);
					if (!alignmentStats)
					{
						alignmentStats =
						{
							fires: 0,
							opportunities: 0,
						};
						predicateStats.byAlignment.set(stats.alignment, alignmentStats);
					}
					alignmentStats.fires += stats.fires;
					alignmentStats.opportunities += stats.opportunities;
				}

				// Accumulate by role
				if (stats.role)
				{
					const normalizedRole = normalizeRole(stats.role);
					if (normalizedRole)
					{
						let roleStats = predicateStats.byRole.get(normalizedRole);
						if (!roleStats)
						{
							roleStats =
							{
								fires: 0,
								opportunities: 0,
							};
							predicateStats.byRole.set(normalizedRole, roleStats);
						}
						roleStats.fires += stats.fires;
						roleStats.opportunities += stats.opportunities;
					}
				}
			}
		}
	}

	return personStats;
}

/**
 * Build SQL INSERT statements for PersonAnnotationStats tables.
 * Clears existing data first (for full recomputation).
 */
function buildPersonAnnotationInsertStatements(
	statsMap: Map<string, PersonAnnotationStatsAccumulator>,
	now: string,
): string[]
{
	// Collect statements by table to ensure parents are inserted before children
	const deleteStatements: string[] = [];
	const parentStatements: string[] = [];
	const alignmentStatements: string[] = [];
	const roleStatements: string[] = [];
	const gameStatements: string[] = [];

	// Clear existing annotation data (children first, then parent)
	deleteStatements.push('DELETE FROM PersonAnnotationGame;');
	deleteStatements.push('DELETE FROM PersonAnnotationRoleStats;');
	deleteStatements.push('DELETE FROM PersonAnnotationAlignmentStats;');
	deleteStatements.push('DELETE FROM PersonAnnotationStats;');

	for (const [personId, predicateMap] of statsMap)
	{
		for (const [predicateName, stats] of predicateMap)
		{
			// Skip predicates with no opportunities (no data to store)
			if (stats.opportunities === 0) continue;

			// Generate a UUID for the annotation stats record
			const annotationId = crypto.randomUUID();

			// Insert main annotation stats (parent)
			parentStatements.push(
				`INSERT INTO PersonAnnotationStats (id, personId, predicateName, fires, opportunities, createdAt, updatedAt) VALUES ('${annotationId}', '${escapeSQL(personId)}', '${escapeSQL(predicateName)}', ${stats.fires}, ${stats.opportunities}, '${now}', '${now}');`,
			);

			// Insert alignment breakdown (child)
			for (const [alignment, alignmentStats] of stats.byAlignment)
			{
				if (alignmentStats.opportunities === 0) continue;
				const alignmentId = crypto.randomUUID();
				alignmentStatements.push(
					`INSERT INTO PersonAnnotationAlignmentStats (id, annotationStatsId, alignment, fires, opportunities) VALUES ('${alignmentId}', '${annotationId}', '${escapeSQL(alignment)}', ${alignmentStats.fires}, ${alignmentStats.opportunities});`,
				);
			}

			// Insert role breakdown (child)
			for (const [role, roleStats] of stats.byRole)
			{
				if (roleStats.opportunities === 0) continue;
				const roleId = crypto.randomUUID();
				roleStatements.push(
					`INSERT INTO PersonAnnotationRoleStats (id, annotationStatsId, role, fires, opportunities) VALUES ('${roleId}', '${annotationId}', '${escapeSQL(role)}', ${roleStats.fires}, ${roleStats.opportunities});`,
				);
			}

			// Insert game instances (child)
			for (const gameInstance of stats.gameInstances)
			{
				const gameId = crypto.randomUUID();
				gameStatements.push(
					`INSERT INTO PersonAnnotationGame (id, annotationStatsId, firebaseKey, fired, role, createdAt) VALUES ('${gameId}', '${annotationId}', '${escapeSQL(gameInstance.firebaseKey)}', ${gameInstance.fired ? 1 : 0}, '${escapeSQL(gameInstance.role)}', '${now}');`,
				);
			}
		}
	}

	// Return in order: deletes, parents, then all children
	return [...deleteStatements, ...parentStatements, ...alignmentStatements, ...roleStatements, ...gameStatements];
}

/**
 * Build SQL INSERT statements for PersonAnnotationStats without DELETE (for resume mode).
 */
function buildPersonAnnotationInsertStatementsWithoutDelete(
	statsMap: Map<string, PersonAnnotationStatsAccumulator>,
	now: string,
): string[]
{
	// Collect statements by table to ensure parents are inserted before children
	const parentStatements: string[] = [];
	const alignmentStatements: string[] = [];
	const roleStatements: string[] = [];
	const gameStatements: string[] = [];

	for (const [personId, predicateMap] of statsMap)
	{
		for (const [predicateName, stats] of predicateMap)
		{
			if (stats.opportunities === 0) continue;

			const annotationId = crypto.randomUUID();

			// Use INSERT OR REPLACE for resumability (parent)
			parentStatements.push(
				`INSERT OR REPLACE INTO PersonAnnotationStats (id, personId, predicateName, fires, opportunities, createdAt, updatedAt) VALUES ('${annotationId}', '${escapeSQL(personId)}', '${escapeSQL(predicateName)}', ${stats.fires}, ${stats.opportunities}, '${now}', '${now}');`,
			);

			for (const [alignment, alignmentStats] of stats.byAlignment)
			{
				if (alignmentStats.opportunities === 0) continue;
				const alignmentId = crypto.randomUUID();
				alignmentStatements.push(
					`INSERT OR REPLACE INTO PersonAnnotationAlignmentStats (id, annotationStatsId, alignment, fires, opportunities) VALUES ('${alignmentId}', '${annotationId}', '${escapeSQL(alignment)}', ${alignmentStats.fires}, ${alignmentStats.opportunities});`,
				);
			}

			for (const [role, roleStats] of stats.byRole)
			{
				if (roleStats.opportunities === 0) continue;
				const roleId = crypto.randomUUID();
				roleStatements.push(
					`INSERT OR REPLACE INTO PersonAnnotationRoleStats (id, annotationStatsId, role, fires, opportunities) VALUES ('${roleId}', '${annotationId}', '${escapeSQL(role)}', ${roleStats.fires}, ${roleStats.opportunities});`,
				);
			}

			for (const gameInstance of stats.gameInstances)
			{
				const gameId = crypto.randomUUID();
				gameStatements.push(
					`INSERT OR REPLACE INTO PersonAnnotationGame (id, annotationStatsId, firebaseKey, fired, role, createdAt) VALUES ('${gameId}', '${annotationId}', '${escapeSQL(gameInstance.firebaseKey)}', ${gameInstance.fired ? 1 : 0}, '${escapeSQL(gameInstance.role)}', '${now}');`,
				);
			}
		}
	}

	// Return in order: parents first, then all children
	return [...parentStatements, ...alignmentStatements, ...roleStatements, ...gameStatements];
}

/**
 * Build SQL UPSERT statements for PersonAnnotationStats (for incremental updates).
 * Deletes existing data for affected people only, then inserts new data.
 */
function buildPersonAnnotationUpsertStatements(
	statsMap: Map<string, PersonAnnotationStatsAccumulator>,
	now: string,
): string[]
{
	// Collect statements by table to ensure parents are inserted before children
	const deleteStatements: string[] = [];
	const parentStatements: string[] = [];
	const alignmentStatements: string[] = [];
	const roleStatements: string[] = [];
	const gameStatements: string[] = [];

	for (const [personId, predicateMap] of statsMap)
	{
		// Delete existing annotation data for this person (children first, then parent)
		deleteStatements.push(
			`DELETE FROM PersonAnnotationGame WHERE annotationStatsId IN (SELECT id FROM PersonAnnotationStats WHERE personId = '${escapeSQL(personId)}');`,
		);
		deleteStatements.push(
			`DELETE FROM PersonAnnotationRoleStats WHERE annotationStatsId IN (SELECT id FROM PersonAnnotationStats WHERE personId = '${escapeSQL(personId)}');`,
		);
		deleteStatements.push(
			`DELETE FROM PersonAnnotationAlignmentStats WHERE annotationStatsId IN (SELECT id FROM PersonAnnotationStats WHERE personId = '${escapeSQL(personId)}');`,
		);
		deleteStatements.push(`DELETE FROM PersonAnnotationStats WHERE personId = '${escapeSQL(personId)}';`);

		for (const [predicateName, stats] of predicateMap)
		{
			if (stats.opportunities === 0) continue;

			const annotationId = crypto.randomUUID();

			parentStatements.push(
				`INSERT INTO PersonAnnotationStats (id, personId, predicateName, fires, opportunities, createdAt, updatedAt) VALUES ('${annotationId}', '${escapeSQL(personId)}', '${escapeSQL(predicateName)}', ${stats.fires}, ${stats.opportunities}, '${now}', '${now}');`,
			);

			for (const [alignment, alignmentStats] of stats.byAlignment)
			{
				if (alignmentStats.opportunities === 0) continue;
				const alignmentId = crypto.randomUUID();
				alignmentStatements.push(
					`INSERT INTO PersonAnnotationAlignmentStats (id, annotationStatsId, alignment, fires, opportunities) VALUES ('${alignmentId}', '${annotationId}', '${escapeSQL(alignment)}', ${alignmentStats.fires}, ${alignmentStats.opportunities});`,
				);
			}

			for (const [role, roleStats] of stats.byRole)
			{
				if (roleStats.opportunities === 0) continue;
				const roleId = crypto.randomUUID();
				roleStatements.push(
					`INSERT INTO PersonAnnotationRoleStats (id, annotationStatsId, role, fires, opportunities) VALUES ('${roleId}', '${annotationId}', '${escapeSQL(role)}', ${roleStats.fires}, ${roleStats.opportunities});`,
				);
			}

			for (const gameInstance of stats.gameInstances)
			{
				const gameId = crypto.randomUUID();
				gameStatements.push(
					`INSERT INTO PersonAnnotationGame (id, annotationStatsId, firebaseKey, fired, role, createdAt) VALUES ('${gameId}', '${annotationId}', '${escapeSQL(gameInstance.firebaseKey)}', ${gameInstance.fired ? 1 : 0}, '${escapeSQL(gameInstance.role)}', '${now}');`,
				);
			}
		}
	}

	// Return in order: deletes, parents, then all children
	return [...deleteStatements, ...parentStatements, ...alignmentStatements, ...roleStatements, ...gameStatements];
}

/**
 * Calculate and build SQL for GlobalAnnotationBaseline from accumulated person stats.
 */
function buildGlobalAnnotationBaselineStatements(
	personStatsMap: Map<string, PersonAnnotationStatsAccumulator>,
	now: string,
): string[]
{
	const statements: string[] = [];

	// Clear existing global baseline data
	statements.push('DELETE FROM GlobalAnnotationRoleBaseline;');
	statements.push('DELETE FROM GlobalAnnotationBaseline;');

	// Aggregate across all people
	const globalStats = new Map<
		string,
		{
			totalFires: number;
			totalOpportunities: number;
			goodFires: number;
			goodOpportunities: number;
			evilFires: number;
			evilOpportunities: number;
			peopleWithData: Set<string>;
			byRole: Map<
				string,
				{
					fires: number;
					opportunities: number;
				}
			>;
		}
	>();

	for (const [personId, predicateMap] of personStatsMap)
	{
		for (const [predicateName, stats] of predicateMap)
		{
			let global = globalStats.get(predicateName);
			if (!global)
			{
				global =
				{
					totalFires: 0,
					totalOpportunities: 0,
					goodFires: 0,
					goodOpportunities: 0,
					evilFires: 0,
					evilOpportunities: 0,
					peopleWithData: new Set(),
					byRole: new Map(),
				};
				globalStats.set(predicateName, global);
			}

			// Track that this person has data for this predicate
			if (stats.opportunities > 0)
			{
				global.peopleWithData.add(personId);
			}

			global.totalFires += stats.fires;
			global.totalOpportunities += stats.opportunities;

			// Alignment breakdown
			const goodStats = stats.byAlignment.get('good');
			if (goodStats)
			{
				global.goodFires += goodStats.fires;
				global.goodOpportunities += goodStats.opportunities;
			}
			const evilStats = stats.byAlignment.get('evil');
			if (evilStats)
			{
				global.evilFires += evilStats.fires;
				global.evilOpportunities += evilStats.opportunities;
			}

			// Role breakdown
			for (const [role, roleStats] of stats.byRole)
			{
				let globalRole = global.byRole.get(role);
				if (!globalRole)
				{
					globalRole =
					{
						fires: 0,
						opportunities: 0,
					};
					global.byRole.set(role, globalRole);
				}
				globalRole.fires += roleStats.fires;
				globalRole.opportunities += roleStats.opportunities;
			}
		}
	}

	// Insert global baselines
	for (const [predicateName, stats] of globalStats)
	{
		if (stats.totalOpportunities === 0) continue;

		statements.push(
			`INSERT INTO GlobalAnnotationBaseline (predicateName, totalFires, totalOpportunities, mappedPeopleCount, goodFires, goodOpportunities, evilFires, evilOpportunities, updatedAt) VALUES ('${escapeSQL(predicateName)}', ${stats.totalFires}, ${stats.totalOpportunities}, ${stats.peopleWithData.size}, ${stats.goodFires}, ${stats.goodOpportunities}, ${stats.evilFires}, ${stats.evilOpportunities}, '${now}');`,
		);

		// Insert role baselines
		for (const [role, roleStats] of stats.byRole)
		{
			if (roleStats.opportunities === 0) continue;
			const roleBaselineId = crypto.randomUUID();
			statements.push(
				`INSERT INTO GlobalAnnotationRoleBaseline (id, predicateName, role, fires, opportunities) VALUES ('${roleBaselineId}', '${escapeSQL(predicateName)}', '${escapeSQL(role)}', ${roleStats.fires}, ${roleStats.opportunities});`,
			);
		}
	}

	return statements;
}

function buildPlayerInsertStatements(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	// Clear existing data
	statements.push('DELETE FROM PlayerEvilTeammateStats;');
	statements.push('DELETE FROM PlayerAssassinStats;');
	statements.push('DELETE FROM PlayerMerlinStats;');
	statements.push('DELETE FROM PlayerLossReasons;');
	statements.push('DELETE FROM PlayerYearlyStats;');
	statements.push('DELETE FROM PlayerRoleStats;');
	statements.push('DELETE FROM PlayerStats;');

	for (const [uid, stats] of statsMap)
	{
		// Base stats
		statements.push(
			`INSERT INTO PlayerStats (uid, name, isMapped, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(uid)}', '${escapeSQL(stats.name)}', ${stats.isMapped ? 1 : 0}, ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats (for all roles, including ones with 0 games)
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT INTO PlayerRoleStats (uid, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(uid)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT INTO PlayerYearlyStats (uid, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(uid)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT INTO PlayerLossReasons (uid, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(uid)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT INTO PlayerMerlinStats (uid, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(uid)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT INTO PlayerAssassinStats (uid, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(uid)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);

		// Evil teammate stats
		statements.push(
			`INSERT INTO PlayerEvilTeammateStats (uid, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(uid)}', ${stats.evilTeammateStats.gamesPlayed}, ${stats.evilTeammateStats.wins}, ${stats.evilTeammateStats.successfulAssassinations}, ${stats.evilTeammateStats.failedAssassinations});`,
		);
	}

	return statements;
}

function buildPlayerInsertStatementsWithoutDelete(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	// No DELETE statements - used when resuming after a failed batch

	for (const [uid, stats] of statsMap)
	{
		// Base stats (use INSERT OR REPLACE to handle duplicates from previous run)
		statements.push(
			`INSERT OR REPLACE INTO PlayerStats (uid, name, isMapped, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(uid)}', '${escapeSQL(stats.name)}', ${stats.isMapped ? 1 : 0}, ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats (for all roles, including ones with 0 games)
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT OR REPLACE INTO PlayerRoleStats (uid, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(uid)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT OR REPLACE INTO PlayerYearlyStats (uid, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(uid)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT OR REPLACE INTO PlayerLossReasons (uid, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(uid)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT OR REPLACE INTO PlayerMerlinStats (uid, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(uid)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT OR REPLACE INTO PlayerAssassinStats (uid, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(uid)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);
	}

	return statements;
}

function buildPlayerUpsertStatements(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	for (const [uid, stats] of statsMap)
	{
		// Delete existing related records for this UID before inserting new ones
		// This ensures clean replacement for the affected players only
		statements.push(`DELETE FROM PlayerEvilTeammateStats WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerAssassinStats WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerMerlinStats WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerLossReasons WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerYearlyStats WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerRoleStats WHERE uid = '${escapeSQL(uid)}';`);
		statements.push(`DELETE FROM PlayerStats WHERE uid = '${escapeSQL(uid)}';`);

		// Base stats
		statements.push(
			`INSERT INTO PlayerStats (uid, name, isMapped, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(uid)}', '${escapeSQL(stats.name)}', ${stats.isMapped ? 1 : 0}, ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats (for all roles, including ones with 0 games)
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT INTO PlayerRoleStats (uid, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(uid)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT INTO PlayerYearlyStats (uid, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(uid)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT INTO PlayerLossReasons (uid, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(uid)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT INTO PlayerMerlinStats (uid, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(uid)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT INTO PlayerAssassinStats (uid, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(uid)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);

		// Evil teammate stats
		statements.push(
			`INSERT INTO PlayerEvilTeammateStats (uid, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(uid)}', ${stats.evilTeammateStats.gamesPlayed}, ${stats.evilTeammateStats.wins}, ${stats.evilTeammateStats.successfulAssassinations}, ${stats.evilTeammateStats.failedAssassinations});`,
		);
	}

	return statements;
}

function buildPersonInsertStatements(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	// Clear existing data
	statements.push('DELETE FROM PersonEvilTeammateStats;');
	statements.push('DELETE FROM PersonAssassinStats;');
	statements.push('DELETE FROM PersonMerlinStats;');
	statements.push('DELETE FROM PersonLossReasons;');
	statements.push('DELETE FROM PersonYearlyStats;');
	statements.push('DELETE FROM PersonRoleStats;');
	statements.push('DELETE FROM PersonStats;');

	for (const [personId, stats] of statsMap)
	{
		// Base stats
		statements.push(
			`INSERT INTO PersonStats (personId, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(personId)}', ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT INTO PersonRoleStats (personId, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(personId)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT INTO PersonYearlyStats (personId, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(personId)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT INTO PersonLossReasons (personId, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(personId)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT INTO PersonMerlinStats (personId, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(personId)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT INTO PersonAssassinStats (personId, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(personId)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);

		// Evil teammate stats
		statements.push(
			`INSERT INTO PersonEvilTeammateStats (personId, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(personId)}', ${stats.evilTeammateStats.gamesPlayed}, ${stats.evilTeammateStats.wins}, ${stats.evilTeammateStats.successfulAssassinations}, ${stats.evilTeammateStats.failedAssassinations});`,
		);
	}

	return statements;
}

function buildPersonInsertStatementsWithoutDelete(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	// No DELETE statements - used when resuming after a failed batch

	for (const [personId, stats] of statsMap)
	{
		// Base stats (use INSERT OR REPLACE to handle duplicates from previous run)
		statements.push(
			`INSERT OR REPLACE INTO PersonStats (personId, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(personId)}', ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT OR REPLACE INTO PersonRoleStats (personId, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(personId)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT OR REPLACE INTO PersonYearlyStats (personId, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(personId)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT OR REPLACE INTO PersonLossReasons (personId, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(personId)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT OR REPLACE INTO PersonMerlinStats (personId, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(personId)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT OR REPLACE INTO PersonAssassinStats (personId, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(personId)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);
	}

	return statements;
}

function buildPersonUpsertStatements(statsMap: Map<string, FullStats>, now: string): string[]
{
	const statements: string[] = [];

	for (const [personId, stats] of statsMap)
	{
		// Delete existing related records for this person before inserting new ones
		// This ensures clean replacement for the affected people only
		statements.push(`DELETE FROM PersonAssassinStats WHERE personId = '${escapeSQL(personId)}';`);
		statements.push(`DELETE FROM PersonMerlinStats WHERE personId = '${escapeSQL(personId)}';`);
		statements.push(`DELETE FROM PersonLossReasons WHERE personId = '${escapeSQL(personId)}';`);
		statements.push(`DELETE FROM PersonYearlyStats WHERE personId = '${escapeSQL(personId)}';`);
		statements.push(`DELETE FROM PersonRoleStats WHERE personId = '${escapeSQL(personId)}';`);
		statements.push(`DELETE FROM PersonStats WHERE personId = '${escapeSQL(personId)}';`);

		// Base stats
		statements.push(
			`INSERT INTO PersonStats (personId, gamesPlayed, wins, goodGames, goodWins, evilGames, evilWins, proposalVotes, proposalApprovals, createdAt, updatedAt) VALUES ('${escapeSQL(personId)}', ${stats.gamesPlayed}, ${stats.wins}, ${stats.goodGames}, ${stats.goodWins}, ${stats.evilGames}, ${stats.evilWins}, ${stats.proposalVotes}, ${stats.proposalApprovals}, '${now}', '${now}');`,
		);

		// Role stats
		for (const role of ALL_ROLES)
		{
			const roleStats = stats.roleStats.get(role) ?? createEmptyRoleStats();
			statements.push(
				`INSERT INTO PersonRoleStats (personId, role, games, wins, losses, threeMissionFails, threeMissionSuccesses, fiveRejectedProposals, merlinAssassinated, wasAssassinated) VALUES ('${escapeSQL(personId)}', '${role}', ${roleStats.games}, ${roleStats.wins}, ${roleStats.losses}, ${roleStats.threeMissionFails}, ${roleStats.threeMissionSuccesses}, ${roleStats.fiveRejectedProposals}, ${roleStats.merlinAssassinated}, ${roleStats.wasAssassinated});`,
			);
		}

		// Yearly stats
		for (const [year, yearlyStats] of stats.yearlyStats)
		{
			statements.push(
				`INSERT INTO PersonYearlyStats (personId, year, games, wins, goodGames, goodWins, evilGames, evilWins) VALUES ('${escapeSQL(personId)}', ${year}, ${yearlyStats.games}, ${yearlyStats.wins}, ${yearlyStats.goodGames}, ${yearlyStats.goodWins}, ${yearlyStats.evilGames}, ${yearlyStats.evilWins});`,
			);
		}

		// Loss reasons
		statements.push(
			`INSERT INTO PersonLossReasons (personId, threeMissionFails, threeMissionSuccessEvil, fiveRejectedProposals, merlinAssassinated) VALUES ('${escapeSQL(personId)}', ${stats.lossReasons.threeMissionFails}, ${stats.lossReasons.threeMissionSuccessEvil}, ${stats.lossReasons.fiveRejectedProposals}, ${stats.lossReasons.merlinAssassinated});`,
		);

		// Merlin stats
		statements.push(
			`INSERT INTO PersonMerlinStats (personId, gamesPlayed, wins, timesAssassinated, survivedAssassination) VALUES ('${escapeSQL(personId)}', ${stats.merlinStats.gamesPlayed}, ${stats.merlinStats.wins}, ${stats.merlinStats.timesAssassinated}, ${stats.merlinStats.survivedAssassination});`,
		);

		// Assassin stats
		statements.push(
			`INSERT INTO PersonAssassinStats (personId, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(personId)}', ${stats.assassinStats.gamesPlayed}, ${stats.assassinStats.wins}, ${stats.assassinStats.successfulAssassinations}, ${stats.assassinStats.failedAssassinations});`,
		);

		// Evil teammate stats
		statements.push(
			`INSERT INTO PersonEvilTeammateStats (personId, gamesPlayed, wins, successfulAssassinations, failedAssassinations) VALUES ('${escapeSQL(personId)}', ${stats.evilTeammateStats.gamesPlayed}, ${stats.evilTeammateStats.wins}, ${stats.evilTeammateStats.successfulAssassinations}, ${stats.evilTeammateStats.failedAssassinations});`,
		);
	}

	return statements;
}

function updateLastStatsProcessedTime(now: string): string
{
	return `UPDATE GameIngestionState SET lastStatsProcessedTime = '${now}', updatedAt = '${now}' WHERE id = 1;`;
}

function getAllGamesForUids(local: boolean, uids: Set<string>): GameData[]
{
	if (uids.size === 0)
	{
		return [];
	}

	console.log(`Fetching all games for ${uids.size} affected UIDs...`);

	// Use PlayerGame to find all games for the affected UIDs
	const uidList = Array.from(uids)
		.map((uid) => `'${escapeSQL(uid)}'`)
		.join(',');
	const gameKeysResult = executeQuery(
		`SELECT DISTINCT firebaseKey FROM PlayerGame WHERE playerUid IN (${uidList})`,
		local,
		FirebaseKeyRowSchema,
	);

	if (gameKeysResult.length === 0)
	{
		console.log('No games found for affected UIDs');
		return [];
	}

	console.log(`Found ${gameKeysResult.length} games for affected players`);

	const games: GameData[] = [];
	const batchSize = 500;
	const totalCount = gameKeysResult.length;

	for (let offset = 0; offset < totalCount; offset += batchSize)
	{
		const batchKeys = gameKeysResult
			.slice(offset, offset + batchSize)
			.map((r) => `'${escapeSQL(r.firebaseKey)}'`)
			.join(',');
		const sql = `SELECT firebaseKey, gameJson, createdAt FROM RawGameData WHERE firebaseKey IN (${batchKeys})`;
		const rawGames = executeQuery(sql, local, RawGameRowSchema);

		for (const raw of rawGames)
		{
			const game = parseGameData(raw);
			if (game)
			{
				games.push(game);
			}
		}
	}

	console.log(`Parsed ${games.length} valid games for affected players`);
	return games;
}

/**
 * Fetch all raw games for annotation processing.
 * Returns raw game data with firebaseKey and gameJson string.
 */
function getAllRawGames(local: boolean): Array<
{
	firebaseKey: string;
	gameJson: string;
}>
{
	console.log('Fetching all raw games for annotation processing...');

	const countResult = executeQuery('SELECT COUNT(*) as count FROM RawGameData', local, CountRowSchema);
	const totalCount = countResult[0]?.count ?? 0;

	const rawGames: Array<
	{
		firebaseKey: string;
		gameJson: string;
	}> = [];
	const batchSize = 500;

	for (let offset = 0; offset < totalCount; offset += batchSize)
	{
		console.log(`Fetching raw games ${offset + 1}-${Math.min(offset + batchSize, totalCount)}...`);
		const sql = `SELECT firebaseKey, gameJson FROM RawGameData LIMIT ${batchSize} OFFSET ${offset}`;
		const batch = executeQuery(sql, local, RawGameKeyAndJsonRowSchema);
		rawGames.push(...batch);
	}

	console.log(`Fetched ${rawGames.length} raw games`);
	return rawGames;
}

/**
 * Fetch raw games for specific firebase keys (used in incremental updates).
 */
function getRawGamesForKeys(
	local: boolean,
	firebaseKeys: string[],
): Array<
{
	firebaseKey: string;
	gameJson: string;
}>
{
	if (firebaseKeys.length === 0)
	{
		return [];
	}

	const rawGames: Array<
	{
		firebaseKey: string;
		gameJson: string;
	}> = [];
	const batchSize = 500;

	for (let offset = 0; offset < firebaseKeys.length; offset += batchSize)
	{
		const batchKeys = firebaseKeys
			.slice(offset, offset + batchSize)
			.map((k) => `'${escapeSQL(k)}'`)
			.join(',');
		const sql = `SELECT firebaseKey, gameJson FROM RawGameData WHERE firebaseKey IN (${batchKeys})`;
		const batch = executeQuery(sql, local, RawGameKeyAndJsonRowSchema);
		rawGames.push(...batch);
	}

	return rawGames;
}

async function runFullRecomputation(args: Args): Promise<void>
{
	const isResuming = args.resumeFromBatch !== null;
	console.log(
		`Running FULL statistics recomputation${isResuming ? ` (resuming from batch ${args.resumeFromBatch})` : ''}...`,
	);
	const startTime = Date.now();

	// Timing: fetch mappings
	const mappingStart = Date.now();
	const {uidToPersonId, personIdToName, personIdToUids} = getPersonMappings(args.local);
	console.log(`⏱️  Fetched mappings in ${Date.now() - mappingStart}ms`);

	// Timing: fetch games
	const gamesStart = Date.now();
	const games = getAllGames(args.local);
	console.log(`⏱️  Fetched games in ${Date.now() - gamesStart}ms`);

	// Timing: fetch raw games for annotation processing
	const rawGamesStart = Date.now();
	const rawGames = getAllRawGames(args.local);
	console.log(`⏱️  Fetched raw games for annotations in ${Date.now() - rawGamesStart}ms`);

	// Timing: calculate player stats
	const playerCalcStart = Date.now();
	const playerStatsMap = calculatePlayerStats(games, uidToPersonId);
	console.log(`⏱️  Calculated player stats for ${playerStatsMap.size} UIDs in ${Date.now() - playerCalcStart}ms`);

	// Timing: calculate person stats
	const personCalcStart = Date.now();
	const personStatsMap = calculatePersonStats(games, personIdToUids, personIdToName);
	console.log(`⏱️  Calculated person stats for ${personStatsMap.size} people in ${Date.now() - personCalcStart}ms`);

	// Timing: calculate annotation stats
	const annotationCalcStart = Date.now();
	const personAnnotationStats = calculatePersonAnnotationStats(rawGames, personIdToUids, uidToPersonId);
	const annotationCount = Array.from(personAnnotationStats.values()).reduce((sum, map) => sum + map.size, 0);
	console.log(
		`⏱️  Calculated annotation stats (${annotationCount} predicate entries for ${personAnnotationStats.size} people) in ${Date.now() - annotationCalcStart}ms`,
	);

	// Build SQL statements
	const now = new Date().toISOString();

	// When resuming, skip DELETE statements (they were already executed in previous run)
	const playerStatements = isResuming
		? buildPlayerInsertStatementsWithoutDelete(playerStatsMap, now)
		: buildPlayerInsertStatements(playerStatsMap, now);
	const personStatements = isResuming
		? buildPersonInsertStatementsWithoutDelete(personStatsMap, now)
		: buildPersonInsertStatements(personStatsMap, now);
	const annotationStatements = isResuming
		? buildPersonAnnotationInsertStatementsWithoutDelete(personAnnotationStats, now)
		: buildPersonAnnotationInsertStatements(personAnnotationStats, now);
	const globalBaselineStatements = isResuming
		? []
		: buildGlobalAnnotationBaselineStatements(personAnnotationStats, now);
	const allStatements = [
		...playerStatements,
		...personStatements,
		...annotationStatements,
		...globalBaselineStatements,
	];
	allStatements.push(updateLastStatsProcessedTime(now));

	const totalBatches = Math.ceil(allStatements.length / BATCH_SIZE);
	console.log(
		`Generated ${allStatements.length} SQL statements (${playerStatements.length} player, ${personStatements.length} person, ${annotationStatements.length} annotation, ${globalBaselineStatements.length} global baseline) in ${totalBatches} batches`,
	);

	// Execute in batches
	const execStart = Date.now();
	const startBatch = args.resumeFromBatch ?? 1;
	const startIndex = (startBatch - 1) * BATCH_SIZE;

	if (isResuming)
	{
		console.log(`⏩ Skipping batches 1-${startBatch - 1}, starting from batch ${startBatch}`);
	}

	for (let i = startIndex; i < allStatements.length; i += BATCH_SIZE)
	{
		const batchNumber = Math.floor(i / BATCH_SIZE) + 1;
		const batch = allStatements.slice(i, i + BATCH_SIZE);
		console.log(`Executing batch ${batchNumber}/${totalBatches} (${batch.length} statements)...`);
		// oxlint-disable-next-line no-await-in-loop -- batches run in order, one wrangler process at a time, so --resume=N can skip the ones already applied
		await executeSQLBatchWithRetry(batch, args.dryRun, args.local, batchNumber);
	}
	console.log(`⏱️  Executed SQL in ${Date.now() - execStart}ms`);

	const totalTime = Date.now() - startTime;
	console.log(`\n✅ Full recomputation complete in ${totalTime}ms`);
	console.log(`   ${playerStatsMap.size} player stats (by UID)`);
	console.log(`   ${personStatsMap.size} person stats (by person ID)`);
	console.log(`   ${annotationCount} annotation predicate entries`);
}

async function runIncrementalUpdate(args: Args): Promise<void>
{
	console.log('Running INCREMENTAL statistics update...');
	const startTime = Date.now();

	// Get the last processed time
	const lastProcessedTime = getLastStatsProcessedTime(args.local);

	// Fetch mappings
	const mappingStart = Date.now();
	const {uidToPersonId, personIdToName, personIdToUids} = getPersonMappings(args.local);
	console.log(`⏱️  Fetched mappings in ${Date.now() - mappingStart}ms`);

	// Fetch only new games since last run
	const gamesStart = Date.now();
	const newGames = getGamesSince(args.local, lastProcessedTime);
	console.log(`⏱️  Fetched new games in ${Date.now() - gamesStart}ms`);

	if (newGames.length === 0)
	{
		console.log('\n✅ No new games to process - statistics are up to date');
		return;
	}

	// Identify affected UIDs and person IDs
	const {affectedUids, affectedPersonIds} = getAffectedUidsAndPersonIds(newGames, uidToPersonId);
	console.log(`Found ${affectedUids.size} affected UIDs and ${affectedPersonIds.size} affected people`);

	// Fetch ALL games for affected players (needed to recompute their full stats)
	const allGamesStart = Date.now();
	const allGamesForAffected = getAllGamesForUids(args.local, affectedUids);
	console.log(`⏱️  Fetched all games for affected players in ${Date.now() - allGamesStart}ms`);

	// Get firebase keys for all games of affected people (for annotation recomputation)
	const affectedGameKeys = allGamesForAffected.map((g) => g.id);

	// Calculate stats only for affected players
	const playerCalcStart = Date.now();
	const playerStatsMap = calculatePlayerStats(allGamesForAffected, uidToPersonId);
	// Filter to only include affected UIDs
	const filteredPlayerStats = new Map<string, FullStats>();
	for (const uid of affectedUids)
	{
		const stats = playerStatsMap.get(uid);
		if (stats)
		{
			filteredPlayerStats.set(uid, stats);
		}
	}
	console.log(
		`⏱️  Calculated player stats for ${filteredPlayerStats.size} affected UIDs in ${Date.now() - playerCalcStart}ms`,
	);

	// Calculate person stats only for affected people
	const personCalcStart = Date.now();
	const filteredPersonIdToUids = new Map<string, string[]>();
	for (const personId of affectedPersonIds)
	{
		const uids = personIdToUids.get(personId);
		if (uids)
		{
			filteredPersonIdToUids.set(personId, uids);
		}
	}
	const personStatsMap = calculatePersonStats(allGamesForAffected, filteredPersonIdToUids, personIdToName);
	console.log(
		`⏱️  Calculated person stats for ${personStatsMap.size} affected people in ${Date.now() - personCalcStart}ms`,
	);

	// Calculate annotation stats only for affected people
	const annotationCalcStart = Date.now();
	const rawGamesForAffected = getRawGamesForKeys(args.local, affectedGameKeys);
	const personAnnotationStats = calculatePersonAnnotationStats(
		rawGamesForAffected,
		filteredPersonIdToUids,
		uidToPersonId,
	);
	const annotationCount = Array.from(personAnnotationStats.values()).reduce((sum, map) => sum + map.size, 0);
	console.log(
		`⏱️  Calculated annotation stats (${annotationCount} predicate entries for ${personAnnotationStats.size} people) in ${Date.now() - annotationCalcStart}ms`,
	);

	// Build upsert SQL statements (only for affected players/people)
	const now = new Date().toISOString();
	const playerStatements = buildPlayerUpsertStatements(filteredPlayerStats, now);
	const personStatements = buildPersonUpsertStatements(personStatsMap, now);
	const annotationStatements = buildPersonAnnotationUpsertStatements(personAnnotationStats, now);
	const allStatements = [...playerStatements, ...personStatements, ...annotationStatements];
	allStatements.push(updateLastStatsProcessedTime(now));

	const totalBatches = Math.ceil(allStatements.length / BATCH_SIZE);
	console.log(
		`Generated ${allStatements.length} SQL statements (${playerStatements.length} player, ${personStatements.length} person, ${annotationStatements.length} annotation) in ${totalBatches} batches`,
	);

	// Execute in batches with retry logic
	const execStart = Date.now();
	for (let i = 0; i < allStatements.length; i += BATCH_SIZE)
	{
		const batchNumber = Math.floor(i / BATCH_SIZE) + 1;
		const batch = allStatements.slice(i, i + BATCH_SIZE);
		console.log(`Executing batch ${batchNumber}/${totalBatches} (${batch.length} statements)...`);
		// oxlint-disable-next-line no-await-in-loop -- batches run in order, one wrangler process at a time, so --resume=N can skip the ones already applied
		await executeSQLBatchWithRetry(batch, args.dryRun, args.local, batchNumber);
	}
	console.log(`⏱️  Executed SQL in ${Date.now() - execStart}ms`);

	const totalTime = Date.now() - startTime;
	console.log(`\n✅ Incremental update complete in ${totalTime}ms`);
	console.log(`   ${newGames.length} new games processed`);
	console.log(`   ${filteredPlayerStats.size} player stats updated (by UID)`);
	console.log(`   ${personStatsMap.size} person stats updated (by person ID)`);
	console.log(`   ${annotationCount} annotation predicate entries updated`);
}

async function main()
{
	const args = parseArgs();
	const target = args.local ? 'local' : 'remote';
	const mode = args.full ? 'full' : 'incremental';
	console.log(`Populate statistics tables from games (${target}, ${mode} mode)`);
	console.log(
		`Options: dryRun=${args.dryRun}, local=${args.local}, full=${args.full}, resumeFromBatch=${args.resumeFromBatch ?? 'none'}`,
	);

	// Resume only makes sense with --full mode
	if (args.resumeFromBatch !== null && !args.full)
	{
		throw new Error('--resume flag requires --full mode');
	}

	// Apply any pending migrations before writing to the database
	if (!args.dryRun)
	{
		applyMigrations(args.local);
	}

	if (args.full)
	{
		await runFullRecomputation(args);
	}
	else
	{
		await runIncrementalUpdate(args);
	}
}

main().catch(console.error);
