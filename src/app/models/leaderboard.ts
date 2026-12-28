/**
 * 🏅 Ranks players for the leaderboard, and separates results worth noticing
 * from ordinary luck.
 */

/** Lifetime totals of one row: a person across all their accounts, or a single account nobody has claimed. */
export interface LeaderboardRecord
{
	href: string;
	name: string;
	/** Names the player's accounts have used, so a person can be found by what they are called in games. */
	accountNames: string[];
	gamesPlayed: number;
	wins: number;
	goodGames: number;
	goodWins: number;
	evilGames: number;
	evilWins: number;
	proposalVotes: number;
	proposalApprovals: number;
}

/** How often each side wins across all players, 0 to 1. */
interface WinBaseline
{
	goodWinRate: number;
	evilWinRate: number;
}

/** Rates are percentages, 0 to 100, and null when the player has nothing to measure. */
export interface LeaderboardRow
{
	record: LeaderboardRecord;
	winRate: number | null;
	goodWinRate: number | null;
	evilWinRate: number | null;
	approvalRate: number | null;
	/** Wins beyond what an average player would have with the same number of good and evil games. */
	aboveExpected: number;
	/** Luck alone produces a gap this large for about one player in a hundred. */
	unusual: boolean;
}

export type LeaderboardColumn =
	| 'gamesPlayed'
	| 'winRate'
	| 'aboveExpected'
	| 'goodWinRate'
	| 'evilWinRate'
	| 'approvalRate';

export interface LeaderboardSort
{
	column: LeaderboardColumn;
	descending: boolean;
}

interface LeaderboardQuery
{
	search: string;
	sort: LeaderboardSort;
	page: number;
}

/** The two-sided 1% point of the normal distribution. */
const UNUSUAL_Z_SCORE = 2.576;
const CHANCE_OF_UNUSUAL = 0.01;

const COLUMNS: readonly LeaderboardColumn[] = [
	'gamesPlayed',
	'winRate',
	'aboveExpected',
	'goodWinRate',
	'evilWinRate',
	'approvalRate',
];

function percentage(part: number, whole: number): number | null
{
	return whole === 0 ? null : (part / whole) * 100;
}

function toRow(record: LeaderboardRecord, baseline: WinBaseline): LeaderboardRow
{
	const {goodWinRate, evilWinRate} = baseline;
	const aboveExpected = record.wins - (record.goodGames * goodWinRate + record.evilGames * evilWinRate);
	const variance =
		record.goodGames * goodWinRate * (1 - goodWinRate) + record.evilGames * evilWinRate * (1 - evilWinRate);

	return {
		record,
		winRate: percentage(record.wins, record.gamesPlayed),
		goodWinRate: percentage(record.goodWins, record.goodGames),
		evilWinRate: percentage(record.evilWins, record.evilGames),
		approvalRate: percentage(record.proposalApprovals, record.proposalVotes),
		aboveExpected,
		unusual: Math.abs(aboveExpected) > UNUSUAL_Z_SCORE * Math.sqrt(variance),
	};
}

function valueOf(row: LeaderboardRow, column: LeaderboardColumn): number | null
{
	return column === 'gamesPlayed' ? row.record.gamesPlayed : row[column];
}

export function rankPlayers(
	records: LeaderboardRecord[],
	baseline: WinBaseline,
	sort: LeaderboardSort,
): LeaderboardRow[]
{
	const direction = sort.descending ? -1 : 1;
	return records
		.map((record) => toRow(record, baseline))
		.toSorted((a, b) =>
		{
			const left = valueOf(a, sort.column);
			const right = valueOf(b, sort.column);
			if (left === null || right === null)
			{
				return Number(left === null) - Number(right === null);
			}
			return direction * (left - right);
		});
}

export function matchesSearch(record: LeaderboardRecord, search: string): boolean
{
	const needle = search.toLowerCase();
	return [record.name, ...record.accountNames].some((name) => name.toLowerCase().includes(needle));
}

interface LuckSummary
{
	players: number;
	unusual: number;
	/** How many players would be flagged if everyone were equally skilled. */
	expectedByChance: number;
}

export function summarizeLuck(rows: LeaderboardRow[]): LuckSummary
{
	return {
		players: rows.length,
		unusual: rows.filter((row) => row.unusual).length,
		expectedByChance: Math.round(rows.length * CHANCE_OF_UNUSUAL),
	};
}

export function parseLeaderboardQuery(params: URLSearchParams): LeaderboardQuery
{
	const column = COLUMNS.find((candidate) => candidate === params.get('sort'));
	return {
		search: (params.get('q') ?? '').trim(),
		sort:
		{
			column: column ?? 'gamesPlayed',
			descending: params.get('dir') !== 'asc',
		},
		page: Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1),
	};
}
