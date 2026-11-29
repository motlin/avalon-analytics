import type {Meta, StoryObj} from '@storybook/react-vite';
import {GamesOverTimeChart} from './GamesOverTimeChart';

const meta: Meta<typeof GamesOverTimeChart> =
{
	title: 'UI/GamesOverTimeChart',
	component: GamesOverTimeChart,
};

export default meta;

type Story = StoryObj<typeof GamesOverTimeChart>;

/** Three years of months with a deterministic wave in each series, including a quiet stretch. */
const threeYears = Array.from(
	{
		length: 36,
	},
	(_, index) =>
	{
		const isQuiet = index >= 14 && index <= 16;
		return {
			month: `${2022 + Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`,
			mine: isQuiet ? 0 : 8 + ((index * 7) % 11),
			known: isQuiet ? 0 : 20 + ((index * 13) % 37),
			unknown: isQuiet ? 0 : 5 + ((index * 5) % 60),
		};
	},
);

export const ThreeYears: Story =
{
	args:
	{
		personName: 'Ada Lovelace',
		months: threeYears,
	},
};

export const SingleMonth: Story =
{
	args:
	{
		personName: 'Ada Lovelace',
		months: [
			{
				month: '2024-01',
				mine: 3,
				known: 1,
				unknown: 0,
			},
		],
	},
};
