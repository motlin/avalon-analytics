import {describe, expect, it} from 'vite-plus/test';
import {countProposalVotes, describeApprovalEffect, regressApprovalAgainstWins} from './voteApproval';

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

function withCorrelation(correlation: number, slope: number, players: number): string
{
	return describeApprovalEffect(
		{
			points: Array.from(
				{
					length: players,
				},
				(_, index) => (
				{
					uid: `uid-${index}`,
					name: `PLAYER ${index}`,
					gamesPlayed: 50,
					approvalRate: 50,
					winRate: 50,
				}),
			),
			trendLine:
			{
				slope,
				intercept: 50,
				correlation,
			},
		},
	);
}

describe('describeApprovalEffect', () =>
{
	it('claims an effect only when the correlation is stronger than chance for that many players', () =>
	{
		expect(
			{
				noEffect: withCorrelation(0.03, 0.01, 236),
				strongEffect: withCorrelation(0.5, 0.3, 236),
				strongNegative: withCorrelation(-0.5, -0.3, 236),
				strongButTooFew: withCorrelation(0.5, 0.3, 5),
				noLine: describeApprovalEffect(
					{
						points: [],
						trendLine: null,
					},
				),
			},
		).toEqual(
			{
				noEffect: "Approving more teams doesn't help you win",
				strongEffect: 'Players who approve more teams win more',
				strongNegative: 'Players who approve more teams win less',
				strongButTooFew: "Approving more teams doesn't help you win",
				noLine: 'Not enough games yet to compare approving and winning',
			},
		);
	});
});
