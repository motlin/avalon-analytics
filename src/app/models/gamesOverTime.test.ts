import {describe, expect, it} from 'vite-plus/test';
import {countGamesByMonth} from './gamesOverTime';

describe('countGamesByMonth', () =>
{
	it('splits each month into mine, known, and unknown games, filling empty months', () =>
	{
		const counts = countGamesByMonth([
			// Mine wins over known: the person played alongside two other known people.
			{
				createdAt: new Date('2024-11-30T23:59:59.999Z'),
				personPlayers: 1,
				knownPlayers: 3,
			},
			{
				createdAt: new Date('2024-11-02T10:00:00.000Z'),
				personPlayers: 0,
				knownPlayers: 2,
			},
			{
				createdAt: new Date('2024-11-03T10:00:00.000Z'),
				personPlayers: 0,
				knownPlayers: 0,
			},
			{
				createdAt: new Date('2024-11-04T10:00:00.000Z'),
				personPlayers: 0,
				knownPlayers: 0,
			},
			// Input is unsorted, and December is skipped entirely.
			{
				createdAt: new Date('2025-01-01T00:00:00.000Z'),
				personPlayers: 2,
				knownPlayers: 2,
			},
		]);

		expect(counts).toEqual([
			{
				month: '2024-11',
				mine: 1,
				known: 1,
				unknown: 2,
			},
			{
				month: '2024-12',
				mine: 0,
				known: 0,
				unknown: 0,
			},
			{
				month: '2025-01',
				mine: 1,
				known: 0,
				unknown: 0,
			},
		]);
	});

	it('returns no months when there are no games', () =>
	{
		expect(countGamesByMonth([])).toEqual([]);
	});
});
