import type {MonthlyGameCounts} from '../models/gamesOverTime';
import styles from './GamesOverTimeChart.module.css';

interface GamesOverTimeChartProps
{
	personName: string;
	months: MonthlyGameCounts[];
}

const WIDTH = 960;
const HEIGHT = 150;
const MARGIN =
{
	top: 12,
	right: 8,
	bottom: 24,
	left: 44,
};
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const BASELINE_Y = MARGIN.top + PLOT_HEIGHT;
const MAXIMUM_BAR_WIDTH = 24;
const BAR_GAP = 2;
const MAXIMUM_TICKS = 3;

type SeriesKey = 'mine' | 'known' | 'unknown';

const SERIES_KEYS: SeriesKey[] = ['mine', 'known', 'unknown'];

const SERIES_CLASS: Record<SeriesKey, string> =
{
	mine: styles.seriesMine,
	known: styles.seriesKnown,
	unknown: styles.seriesUnknown,
};

/** The smallest 1, 2, or 5 times a power of ten that covers `maximum` in at most MAXIMUM_TICKS steps. */
function tickStep(maximum: number): number
{
	for (let magnitude = 1; ; magnitude *= 10)
	{
		for (const multiple of [1, 2, 5])
		{
			const step = multiple * magnitude;
			if (step * MAXIMUM_TICKS >= maximum)
			{
				return step;
			}
		}
	}
}

function formatMonth(month: string): string
{
	return new Date(`${month}-01T00:00:00Z`).toLocaleDateString(
		'en-US',
		{
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC',
		},
	);
}

function formatCount(count: number): string
{
	return count.toLocaleString('en-US');
}

/** A column that is square at the baseline and rounded at the top by `radius`. */
function columnPath(x: number, y: number, width: number, height: number, radius: number): string
{
	return [
		`M${x},${y + height}`,
		`V${y + radius}`,
		`Q${x},${y} ${x + radius},${y}`,
		`H${x + width - radius}`,
		`Q${x + width},${y} ${x + width},${y + radius}`,
		`V${y + height}`,
		'Z',
	].join(' ');
}

interface SeriesPanelProps
{
	seriesKey: SeriesKey;
	seriesLabel: Record<SeriesKey, string>;
	months: MonthlyGameCounts[];
}

/** One series as monthly columns on its own y-scale, so a quiet series is not flattened by a busy one. */
function SeriesPanel({seriesKey, seriesLabel, months}: SeriesPanelProps)
{
	const total = months.reduce((sum, month) => sum + month[seriesKey], 0);
	const largestMonth = Math.max(1, ...months.map((month) => month[seriesKey]));
	const step = tickStep(largestMonth);
	const axisMaximum = step * Math.ceil(largestMonth / step);
	const ticks = Array.from(
		{
			length: axisMaximum / step + 1,
		},
		(_, index) => index * step,
	);
	const yOf = (games: number) => BASELINE_Y - (games / axisMaximum) * PLOT_HEIGHT;

	const slotWidth = PLOT_WIDTH / months.length;
	const barWidth = Math.max(1, Math.min(MAXIMUM_BAR_WIDTH, slotWidth - BAR_GAP));

	return (
		<section className={styles.panel}>
			<h4 className={styles.panelTitle}>
				<span className={`${styles.swatch} ${SERIES_CLASS[seriesKey]}`} />
				{seriesLabel[seriesKey]}
				<span className={styles.panelTotal}>{formatCount(total)} games</span>
			</h4>
			<svg
				className={styles.chart}
				viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an inline <svg> chart cannot be an <img>; role="img" with aria-label is the accessible pattern
				role="img"
				aria-label={`${seriesLabel[seriesKey]}: games per month`}
			>
				{ticks.map((tick) => (
					<g key={tick}>
						<line
							className={tick === 0 ? styles.baseline : styles.gridline}
							x1={MARGIN.left}
							x2={WIDTH - MARGIN.right}
							y1={yOf(tick)}
							y2={yOf(tick)}
						/>
						<text className={styles.yTick} x={MARGIN.left - 8} y={yOf(tick)} dy="0.32em">
							{formatCount(tick)}
						</text>
					</g>
				))}

				{months.map((month, index) =>
				{
					const slotX = MARGIN.left + index * slotWidth;
					const games = month[seriesKey];
					const top = yOf(games);
					const height = BASELINE_Y - top;

					return (
						<g key={month.month} className={styles.month}>
							<title>
								{[
									formatMonth(month.month),
									...SERIES_KEYS.map((key) => `${formatCount(month[key])} ${seriesLabel[key]}`),
								].join('\n')}
							</title>
							<rect
								className={styles.hitArea}
								x={slotX}
								y={MARGIN.top}
								width={slotWidth}
								height={PLOT_HEIGHT}
							/>
							{games > 0 && (
								<path
									className={SERIES_CLASS[seriesKey]}
									d={columnPath(
										slotX + (slotWidth - barWidth) / 2,
										top,
										barWidth,
										height,
										Math.min(4, barWidth / 2, height),
									)}
								/>
							)}
							{month.month.endsWith('-01') && (
								<text className={styles.xTick} x={slotX + slotWidth / 2} y={BASELINE_Y + 16}>
									{month.month.slice(0, 4)}
								</text>
							)}
						</g>
					);
				})}
			</svg>
		</section>
	);
}

/**
 * Monthly columns of every game on record, one panel per way the person
 * relates to a game. Server-rendered SVG; hover details come from native
 * `<title>` tooltips and the table below carries every value.
 */
export function GamesOverTimeChart({personName, months}: GamesOverTimeChartProps)
{
	if (months.length === 0)
	{
		return null;
	}

	const seriesLabel: Record<SeriesKey, string> =
	{
		mine: `${personName}'s games`,
		known: 'Other known people',
		unknown: 'Unknown players only',
	};

	return (
		<div className={styles.container}>
			<h3 className={styles.title}>Games Over Time</h3>
			<p className={styles.subtitle}>
				All recorded games per month, split by who played. Each panel has its own scale.
			</p>

			{SERIES_KEYS.map((key) => (
				<SeriesPanel key={key} seriesKey={key} seriesLabel={seriesLabel} months={months} />
			))}

			<details className={styles.tableDetails}>
				<summary>Show as table</summary>
				<table className={styles.table}>
					<thead>
						<tr>
							<th className={styles.headerMonth}>Month</th>
							{SERIES_KEYS.map((key) => (
								<th key={key} className={styles.headerNum}>
									{seriesLabel[key]}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{months.map((month) => (
							<tr key={month.month}>
								<td>{formatMonth(month.month)}</td>
								{SERIES_KEYS.map((key) => (
									<td key={key} className={styles.numCell}>
										{formatCount(month[key])}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</div>
	);
}
