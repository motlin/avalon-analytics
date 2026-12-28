/**
 * 🗳️ How often each player approves team proposals, and whether approving
 * more goes with winning more.
 */

import {linearRegression, sampleCorrelation} from 'simple-statistics';

/** The part of a mission that proposal voting needs. */
export interface VotedMission
{
	proposals: Array<
	{
		/** Names of the players who approved the proposal. */
		votes: string[];
		state: string;
	}>;
}

interface ProposalVoteCounts
{
	/** Proposals the player voted on. */
	proposalVotes: number;
	/** Proposals the player approved. */
	proposalApprovals: number;
}

/**
 * Count one player's votes in one game. Every player votes on every proposal
 * that reaches a result, so only pending proposals are left out.
 */
export function countProposalVotes(missions: VotedMission[], playerName: string): ProposalVoteCounts
{
	const votedProposals = missions
		.flatMap((mission) => mission.proposals)
		.filter((proposal) => proposal.state !== 'PENDING');

	return {
		proposalVotes: votedProposals.length,
		proposalApprovals: votedProposals.filter((proposal) => proposal.votes.includes(playerName)).length,
	};
}

/** One player's lifetime totals, as stored in PlayerStats. */
interface PlayerVoteRecord
{
	uid: string;
	name: string;
	gamesPlayed: number;
	wins: number;
	proposalVotes: number;
	proposalApprovals: number;
}

export interface ApprovalWinPoint
{
	uid: string;
	name: string;
	gamesPlayed: number;
	/** Percentage of proposals the player approved, 0 to 100. */
	approvalRate: number;
	/** Percentage of games the player won, 0 to 100. */
	winRate: number;
}

/** Least-squares line `winRate = slope * approvalRate + intercept`. */
interface TrendLine
{
	slope: number;
	intercept: number;
	/** Pearson correlation between approval rate and win rate, -1 to 1. */
	correlation: number;
}

export interface ApprovalWinRegression
{
	points: ApprovalWinPoint[];
	/** Null when there are too few points, or no spread on an axis, to define a line. */
	trendLine: TrendLine | null;
}

const MINIMUM_POINTS_FOR_TREND_LINE = 3;

function hasSpread(values: number[]): boolean
{
	return values.some((value) => value !== values[0]);
}

/**
 * Plot each player's approval rate against their win rate and regress the
 * second on the first. Players with no recorded votes have no approval rate
 * and are left out.
 */
export function regressApprovalAgainstWins(players: PlayerVoteRecord[]): ApprovalWinRegression
{
	const points = players
		.filter((player) => player.proposalVotes > 0 && player.gamesPlayed > 0)
		.map((player) => (
		{
			uid: player.uid,
			name: player.name,
			gamesPlayed: player.gamesPlayed,
			approvalRate: (player.proposalApprovals / player.proposalVotes) * 100,
			winRate: (player.wins / player.gamesPlayed) * 100,
		}));

	const approvalRates = points.map((point) => point.approvalRate);
	const winRates = points.map((point) => point.winRate);

	if (points.length < MINIMUM_POINTS_FOR_TREND_LINE || !hasSpread(approvalRates) || !hasSpread(winRates))
	{
		return {
			points,
			trendLine: null,
		};
	}

	const line = linearRegression(points.map((point) => [point.approvalRate, point.winRate]));

	return {
		points,
		trendLine:
		{
			slope: line.m,
			intercept: line.b,
			correlation: sampleCorrelation(approvalRates, winRates),
		},
	};
}

/** The two-sided 5% point of the normal distribution. */
const SIGNIFICANT_Z_SCORE = 1.96;

/** The chart's answer in one sentence, using Fisher's transformation to test the correlation against zero. */
export function describeApprovalEffect({points, trendLine}: ApprovalWinRegression): string
{
	if (trendLine === null || points.length <= MINIMUM_POINTS_FOR_TREND_LINE)
	{
		return 'Not enough games yet to compare approving and winning';
	}

	const zScore = Math.atanh(trendLine.correlation) * Math.sqrt(points.length - 3);
	if (Math.abs(zScore) < SIGNIFICANT_Z_SCORE)
	{
		return "Approving more teams doesn't help you win";
	}
	return `Players who approve more teams win ${zScore > 0 ? 'more' : 'less'}`;
}
