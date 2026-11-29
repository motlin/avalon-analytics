import {describe, expect, it} from 'vite-plus/test';
import {countProposalVotes, regressApprovalAgainstWins} from './voteApproval';

describe('countProposalVotes', () =>
{
	it('counts the proposals a player voted on and the ones they approved, skipping pending proposals', () =>
	{
		const missions = [
			{
				proposals: [
					{
						votes: ['BOB'],
						state: 'REJECTED',
					},
					{
						votes: ['ALICE', 'BOB'],
						state: 'APPROVED',
					},
				],
			},
			{
				proposals: [
					{
						votes: ['ALICE'],
						state: 'REJECTED',
					},
					// Nobody has voted on a pending proposal yet, so it is not a rejection by anyone.
					{
						votes: [],
						state: 'PENDING',
					},
				],
			},
			{
				proposals: [],
			},
		];

		expect(countProposalVotes(missions, 'ALICE')).toEqual(
			{
				proposalVotes: 3,
				proposalApprovals: 2,
			},
		);
	});
});

describe('regressApprovalAgainstWins', () =>
{
	it('turns counts into percentages and fits a least-squares trend line through them', () =>
	{
		const regression = regressApprovalAgainstWins([
			{
				uid: 'uid-1',
				name: 'ALICE',
				gamesPlayed: 100,
				wins: 40,
				proposalVotes: 1000,
				proposalApprovals: 200,
			},
			{
				uid: 'uid-2',
				name: 'BOB',
				gamesPlayed: 50,
				wins: 25,
				proposalVotes: 400,
				proposalApprovals: 160,
			},
			{
				uid: 'uid-3',
				name: 'CAROL',
				gamesPlayed: 200,
				wins: 120,
				proposalVotes: 500,
				proposalApprovals: 300,
			},
			// No recorded votes means no approval rate, so the player is left out.
			{
				uid: 'uid-4',
				name: 'DAVE',
				gamesPlayed: 80,
				wins: 80,
				proposalVotes: 0,
				proposalApprovals: 0,
			},
		]);

		expect(regression).toEqual(
			{
				points: [
					{
						uid: 'uid-1',
						name: 'ALICE',
						gamesPlayed: 100,
						approvalRate: 20,
						winRate: 40,
					},
					{
						uid: 'uid-2',
						name: 'BOB',
						gamesPlayed: 50,
						approvalRate: 40,
						winRate: 50,
					},
					{
						uid: 'uid-3',
						name: 'CAROL',
						gamesPlayed: 200,
						approvalRate: 60,
						winRate: 60,
					},
				],
				trendLine:
				{
					slope: 0.5,
					intercept: 30,
					correlation: 1,
				},
			},
		);
	});

	it('fits no trend line when the points cannot define one', () =>
	{
		const twoPlayersWithTheSameApprovalRate = [
			{
				uid: 'uid-1',
				name: 'ALICE',
				gamesPlayed: 10,
				wins: 4,
				proposalVotes: 10,
				proposalApprovals: 5,
			},
			{
				uid: 'uid-2',
				name: 'BOB',
				gamesPlayed: 10,
				wins: 6,
				proposalVotes: 20,
				proposalApprovals: 10,
			},
		];

		expect(regressApprovalAgainstWins(twoPlayersWithTheSameApprovalRate).trendLine).toBeNull();
		expect(regressApprovalAgainstWins([])).toEqual(
			{
				points: [],
				trendLine: null,
			},
		);
	});
});
