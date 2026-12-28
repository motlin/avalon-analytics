import {type ApprovalWinPoint, type ApprovalWinRegression, describeApprovalEffect} from '../models/voteApproval';
import styles from './ApprovalWinChart.module.css';

interface ApprovalWinChartProps
{
	regression: ApprovalWinRegression;
	/** Players with fewer games than this were left out by the caller. */
	minimumGames: number;
}

interface Domain
{
	minimum: number;
	maximum: number;
}

const WIDTH = 720;
const HEIGHT = 400;
const MARGIN =
{
	top: 12,
	right: 16,
	bottom: 44,
	left: 52,
};
const PLOT_WIDTH = WIDTH - MARGIN.left - MARGIN.right;
const PLOT_HEIGHT = HEIGHT - MARGIN.top - MARGIN.bottom;
const TICK_STEP = 10;
const DOT_RADIUS = 4;
const HIT_RADIUS = 9;

/** The percentages' range, widened outward to whole tick steps. */
function domainOf(percentages: number[]): Domain
{
	const minimum = Math.floor(Math.min(...percentages) / TICK_STEP) * TICK_STEP;
	const maximum = Math.ceil(Math.max(...percentages) / TICK_STEP) * TICK_STEP;
	// A single distinct value sitting on a tick would otherwise give a zero-width domain.
	return {
		minimum,
		maximum: Math.max(maximum, minimum + TICK_STEP),
	};
}

function ticksOf(domain: Domain): number[]
{
	return Array.from(
		{
			length: (domain.maximum - domain.minimum) / TICK_STEP + 1,
		},
		(_, index) => domain.minimum + index * TICK_STEP,
	);
}

function formatPercentage(percentage: number): string
{
	return `${percentage.toFixed(1)}%`;
}

function describePoint(point: ApprovalWinPoint): string
{
	return [
		point.name,
		`Approves ${formatPercentage(point.approvalRate)} of proposals`,
		`Wins ${formatPercentage(point.winRate)} of ${point.gamesPlayed} games`,
	].join('\n');
}

/**
 * Scatter of every player's proposal approval rate against their win rate,
 * with a least-squares trend line. Server-rendered SVG; hover details come
 * from native `<title>` tooltips and the collapsed table carries every value.
 */
export function ApprovalWinChart({regression, minimumGames}: ApprovalWinChartProps)
{
	const {points, trendLine} = regression;
	if (points.length === 0)
	{
		return null;
	}

	const xDomain = domainOf(points.map((point) => point.approvalRate));
	const yDomain = domainOf(points.map((point) => point.winRate));
	const xOf = (approvalRate: number) =>
		MARGIN.left + ((approvalRate - xDomain.minimum) / (xDomain.maximum - xDomain.minimum)) * PLOT_WIDTH;
	const yOf = (winRate: number) =>
		MARGIN.top + PLOT_HEIGHT - ((winRate - yDomain.minimum) / (yDomain.maximum - yDomain.minimum)) * PLOT_HEIGHT;

	// The line spans only the approval rates that were observed, not the whole axis.
	const approvalRates = points.map((point) => point.approvalRate);
	const lineStart = Math.min(...approvalRates);
	const lineEnd = Math.max(...approvalRates);
	const byApprovalRate = points.toSorted((a, b) => b.approvalRate - a.approvalRate);

	return (
		<div className={styles.container}>
			<h3 className={styles.title}>{describeApprovalEffect(regression)}</h3>
			<p className={styles.subtitle}>
				Each dot is one of the {points.length} accounts with at least {minimumGames} games: the share of team
				proposals they approved against the share of games they won.
				{trendLine && (
					<>
						{' '}
						Along the trend line, win rate {trendLine.slope < 0 ? 'falls' : 'rises'}{' '}
						{Math.abs(trendLine.slope * TICK_STEP).toFixed(1)} points for every {TICK_STEP} points of
						approval rate (r = {trendLine.correlation.toFixed(2)}).
					</>
				)}
			</p>

			<svg
				className={styles.chart}
				viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
				// oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- an inline <svg> chart cannot be an <img>; role="img" with aria-label is the accessible pattern
				role="img"
				aria-label="Proposal approval rate against win rate, one dot per player"
			>
				<clipPath id="approval-win-plot">
					<rect x={MARGIN.left} y={MARGIN.top} width={PLOT_WIDTH} height={PLOT_HEIGHT} />
				</clipPath>

				{ticksOf(yDomain).map((tick) => (
					<g key={tick}>
						<line
							className={tick === yDomain.minimum ? styles.baseline : styles.gridline}
							x1={MARGIN.left}
							x2={WIDTH - MARGIN.right}
							y1={yOf(tick)}
							y2={yOf(tick)}
						/>
						<text className={styles.yTick} x={MARGIN.left - 8} y={yOf(tick)} dy="0.32em">
							{tick}%
						</text>
					</g>
				))}
				{ticksOf(xDomain).map((tick) => (
					<text key={tick} className={styles.xTick} x={xOf(tick)} y={MARGIN.top + PLOT_HEIGHT + 16}>
						{tick}%
					</text>
				))}
				<text className={styles.axisTitle} x={MARGIN.left + PLOT_WIDTH / 2} y={HEIGHT - 6}>
					Proposals approved
				</text>
				<text
					className={styles.axisTitle}
					transform={`translate(12 ${MARGIN.top + PLOT_HEIGHT / 2}) rotate(-90)`}
				>
					Games won
				</text>

				{points.map((point) => (
					<a key={point.uid} href={`/players/${point.uid}`} className={styles.point}>
						<title>{describePoint(point)}</title>
						<circle
							className={styles.hitArea}
							cx={xOf(point.approvalRate)}
							cy={yOf(point.winRate)}
							r={HIT_RADIUS}
						/>
						<circle
							className={styles.dot}
							cx={xOf(point.approvalRate)}
							cy={yOf(point.winRate)}
							r={DOT_RADIUS}
						/>
					</a>
				))}

				{trendLine && (
					<line
						className={styles.trendLine}
						clipPath="url(#approval-win-plot)"
						x1={xOf(lineStart)}
						y1={yOf(trendLine.slope * lineStart + trendLine.intercept)}
						x2={xOf(lineEnd)}
						y2={yOf(trendLine.slope * lineEnd + trendLine.intercept)}
					/>
				)}
			</svg>

			<details className={styles.tableDetails}>
				<summary>Show as table</summary>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Player</th>
							<th className={styles.numCell}>Games</th>
							<th className={styles.numCell}>Proposals approved</th>
							<th className={styles.numCell}>Games won</th>
						</tr>
					</thead>
					<tbody>
						{byApprovalRate.map((point) => (
							<tr key={point.uid}>
								<td>
									<a href={`/players/${point.uid}`}>{point.name}</a>
								</td>
								<td className={styles.numCell}>{point.gamesPlayed}</td>
								<td className={styles.numCell}>{formatPercentage(point.approvalRate)}</td>
								<td className={styles.numCell}>{formatPercentage(point.winRate)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</div>
	);
}
