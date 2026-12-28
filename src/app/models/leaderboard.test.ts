import {describe, expect, it} from 'vite-plus/test';
import {type LeaderboardRecord, matchesSearch, parseLeaderboardQuery, rankPlayers, summarizeLuck} from './leaderboard';

const baseline =
{
	goodWinRate: 0.4,
	evilWinRate: 0.6,
};

function record(overrides: Partial<LeaderboardRecord>): LeaderboardRecord
{
	return {
		href: '/players/uid-1',
		name: 'ALICE',
		accountNames: [],
		gamesPlayed: 100,
		wins: 50,
		goodGames: 50,
		goodWins: 20,
		evilGames: 50,
		evilWins: 30,
		proposalVotes: 200,
		proposalApprovals: 100,
		...overrides,
	};
}

describe('rankPlayers', () =>
{
	it('compares wins with what the roles predict, and flags only results that luck rarely explains', () =>
	{
		const average = record({});
		const unusual = record(
			{
				name: 'BOB',
				wins: 70,
				goodWins: 35,
				evilWins: 35,
			},
		);
		// Winning 60 of 100 is ordinary for someone who was always evil.
		const alwaysEvil = record(
			{
				name: 'CAROL',
				wins: 60,
				goodGames: 0,
				goodWins: 0,
				evilGames: 100,
				evilWins: 60,
				proposalVotes: 0,
				proposalApprovals: 0,
			},
		);

		expect(
			rankPlayers(
				[average, unusual, alwaysEvil],
				baseline,
				{
					column: 'aboveExpected',
					descending: true,
				},
			),
		).toEqual([
			{
				record: unusual,
				winRate: 70,
				goodWinRate: 70,
				evilWinRate: 70,
				approvalRate: 50,
				aboveExpected: 20,
				unusual: true,
			},
			{
				record: average,
				winRate: 50,
				goodWinRate: 40,
				evilWinRate: 60,
				approvalRate: 50,
				aboveExpected: 0,
				unusual: false,
			},
			{
				record: alwaysEvil,
				winRate: 60,
				goodWinRate: null,
				evilWinRate: 60,
				approvalRate: null,
				aboveExpected: 0,
				unusual: false,
			},
		]);
	});

	it('sorts players without a value last in both directions', () =>
	{
		const low = record(
			{
				name: 'LOW',
				proposalApprovals: 20,
			},
		);
		const high = record(
			{
				name: 'HIGH',
				proposalApprovals: 180,
			},
		);
		const none = record(
			{
				name: 'NONE',
				proposalVotes: 0,
				proposalApprovals: 0,
			},
		);
		const namesSorted = (descending: boolean) =>
			rankPlayers(
				[none, low, high],
				baseline,
				{
					column: 'approvalRate',
					descending,
				},
			).map((row) => row.record.name);

		expect(
			{
				descending: namesSorted(true),
				ascending: namesSorted(false),
			},
		).toEqual(
			{
				descending: ['HIGH', 'LOW', 'NONE'],
				ascending: ['LOW', 'HIGH', 'NONE'],
			},
		);
	});
});

describe('matchesSearch', () =>
{
	it('finds a player by their own name or an account name, ignoring case', () =>
	{
		const player = record(
			{
				name: 'Alice Example',
				accountNames: ['WIZARD'],
			},
		);
		expect(['example', 'wiz', 'bob', ''].filter((search) => matchesSearch(player, search))).toEqual([
			'example',
			'wiz',
			'',
		]);
	});
});

describe('summarizeLuck', () =>
{
	it('counts the unusual players against how many chance alone would flag', () =>
	{
		const rows = rankPlayers(
			[
				record({}),
				record(
					{
						wins: 70,
					},
				),
				record(
					{
						wins: 30,
					},
				),
			],
			baseline,
			{
				column: 'gamesPlayed',
				descending: true,
			},
		);

		expect(summarizeLuck(rows)).toEqual(
			{
				players: 3,
				unusual: 2,
				expectedByChance: 0,
			},
		);
	});
});

describe('parseLeaderboardQuery', () =>
{
	it('reads the search, sort and page, and falls back when they are missing or invalid', () =>
	{
		expect(
			{
				full: parseLeaderboardQuery(new URLSearchParams('q=+bob+&sort=winRate&dir=asc&page=3')),
				empty: parseLeaderboardQuery(new URLSearchParams()),
				invalid: parseLeaderboardQuery(new URLSearchParams('sort=constructor&dir=up&page=-2')),
			},
		).toEqual(
			{
				full:
				{
					search: 'bob',
					sort:
					{
						column: 'winRate',
						descending: false,
					},
					page: 3,
				},
				empty:
				{
					search: '',
					sort:
					{
						column: 'gamesPlayed',
						descending: true,
					},
					page: 1,
				},
				invalid:
				{
					search: '',
					sort:
					{
						column: 'gamesPlayed',
						descending: true,
					},
					page: 1,
				},
			},
		);
	});
});
