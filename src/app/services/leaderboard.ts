import {type LeaderboardRecord, type LeaderboardRow, type LeaderboardSort, rankPlayers} from '../models/leaderboard';
import {db} from '@/db';

/** Below this many games a win rate says almost nothing, so shorter histories only appear in searches. */
export const MINIMUM_GAMES_FOR_LEADERBOARD = 20;

type Totals = Omit<LeaderboardRecord, 'href' | 'name' | 'accountNames'>;
type Identity = Pick<LeaderboardRecord, 'href' | 'name' | 'accountNames'>;

function toRecord(totals: Totals, identity: Identity): LeaderboardRecord
{
	return {
		...totals,
		...identity,
	};
}

function rateOf(wins: number | null, games: number | null): number
{
	return games ? (wins ?? 0) / games : 0;
}

/**
 * Everyone with enough games, best first by the chosen column. A person's
 * accounts are combined into one row; accounts nobody has claimed get their own.
 */
export async function loadLeaderboard(sort: LeaderboardSort, minimumGames: number): Promise<LeaderboardRow[]>
{
	const [{_sum: sums}, people, mappedAccounts, unmappedAccounts] = await Promise.all([
		db.playerStats.aggregate(
			{
				_sum:
				{
					goodGames: true,
					goodWins: true,
					evilGames: true,
					evilWins: true,
				},
			},
		),
		db.personStats.findMany(
			{
				where:
				{
					gamesPlayed:
					{
						gte: minimumGames,
					},
				},
				include:
				{
					person:
					{
						include:
						{
							uids: true,
						},
					},
				},
			},
		),
		db.playerStats.findMany(
			{
				where:
				{
					isMapped: true,
				},
				select:
				{
					uid: true,
					name: true,
				},
			},
		),
		db.playerStats.findMany(
			{
				where:
				{
					isMapped: false,
					gamesPlayed:
					{
						gte: minimumGames,
					},
				},
			},
		),
	]);

	const accountNames = new Map(mappedAccounts.map((account) => [account.uid, account.name]));
	const records: LeaderboardRecord[] = [
		...people.map((stats) =>
			toRecord(
				stats,
				{
					href: `/person/${stats.personId}`,
					name: stats.person.name,
					accountNames: [
						...new Set(stats.person.uids.flatMap(({uid}) => accountNames.get(uid) ?? [])),
					].toSorted((a, b) => a.localeCompare(b)),
				},
			),
		),
		...unmappedAccounts.map((stats) =>
			toRecord(
				stats,
				{
					href: `/players/${stats.uid}`,
					name: stats.name,
					accountNames: [],
				},
			),
		),
	];

	return rankPlayers(
		records,
		{
			goodWinRate: rateOf(sums.goodWins, sums.goodGames),
			evilWinRate: rateOf(sums.evilWins, sums.evilGames),
		},
		sort,
	);
}
