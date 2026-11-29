import type {Meta, StoryObj} from '@storybook/react-vite';
import {regressApprovalAgainstWins} from '../models/voteApproval';
import {ApprovalWinChart} from './ApprovalWinChart';

const meta: Meta<typeof ApprovalWinChart> =
{
	title: 'UI/ApprovalWinChart',
	component: ApprovalWinChart,
};

export default meta;

type Story = StoryObj<typeof ApprovalWinChart>;

/** Sixty players whose win rate drifts up with approval rate, with a deterministic scatter around the trend. */
const sixtyPlayers = Array.from(
	{
		length: 60,
	},
	(_, index) =>
	{
		const gamesPlayed = 50 + ((index * 37) % 400);
		const proposalVotes = gamesPlayed * 7;
		const approvalPercentage = 32 + ((index * 17) % 30);
		const winPercentage = 30 + approvalPercentage * 0.4 + (((index * 29) % 21) - 10);
		return {
			uid: `uid-${index}`,
			name: `PLAYER ${index + 1}`,
			gamesPlayed,
			wins: Math.round((gamesPlayed * winPercentage) / 100),
			proposalVotes,
			proposalApprovals: Math.round((proposalVotes * approvalPercentage) / 100),
		};
	},
);

export const SixtyPlayers: Story =
{
	args:
	{
		regression: regressApprovalAgainstWins(sixtyPlayers),
		minimumGames: 50,
	},
};

/** Too few players for a trend line, so only the dots are drawn. */
export const TwoPlayers: Story =
{
	args:
	{
		regression: regressApprovalAgainstWins(sixtyPlayers.slice(0, 2)),
		minimumGames: 50,
	},
};
