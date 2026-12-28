import {env} from 'cloudflare:workers';
import type {RequestInfo} from 'rwsdk/worker';
import {Breadcrumb} from '../../components/Breadcrumb';
import
{
	type LeaderboardColumn,
	type LeaderboardSort,
	matchesSearch,
	parseLeaderboardQuery,
} from '../../models/leaderboard';
import {loadLeaderboard, MINIMUM_GAMES_FOR_LEADERBOARD} from '../../services/leaderboard';
import {setupDb} from '@/db';
import styles from './PlayersPage.module.css';

const PLAYERS_PER_PAGE = 100;

const COLUMN_HEADINGS: Array<
{
	column: LeaderboardColumn;
	heading: string;
}> = [
	{
		column: 'gamesPlayed',
		heading: 'Games',
	},
	{
		column: 'winRate',
		heading: 'Win %',
	},
	{
		column: 'aboveExpected',
		heading: 'Wins vs expected',
	},
	{
		column: 'goodWinRate',
		heading: 'Good win %',
	},
	{
		column: 'evilWinRate',
		heading: 'Evil win %',
	},
	{
		column: 'approvalRate',
		heading: 'Teams approved',
	},
];

function formatRate(rate: number | null): string
{
	return rate === null ? '-' : `${rate.toFixed(0)}%`;
}

function formatDifference(difference: number): string
{
	const rounded = Math.round(difference);
	return rounded > 0 ? `+${rounded}` : `${rounded}`.replace('-', '−');
}

function buildUrl(search: string, sort: LeaderboardSort, page = 1): string
{
	const params = new URLSearchParams();
	if (search) params.set('q', search);
	params.set('sort', sort.column);
	if (!sort.descending) params.set('dir', 'asc');
	if (page > 1) params.set('page', `${page}`);
	return `/players?${params}`;
}

function ariaSort(sort: LeaderboardSort, column: LeaderboardColumn): 'ascending' | 'descending' | undefined
{
	if (sort.column !== column) return undefined;
	return sort.descending ? 'descending' : 'ascending';
}

export async function PlayersPage({request}: RequestInfo)
{
	const {search, sort, page} = parseLeaderboardQuery(new URL(request.url).searchParams);

	await setupDb(env);
	const everyone = await loadLeaderboard(sort, search ? 1 : MINIMUM_GAMES_FOR_LEADERBOARD);
	const matches = search ? everyone.filter((row) => matchesSearch(row.record, search)) : everyone;

	const totalPages = Math.max(1, Math.ceil(matches.length / PLAYERS_PER_PAGE));
	const currentPage = Math.min(page, totalPages);
	const rows = matches.slice((currentPage - 1) * PLAYERS_PER_PAGE, currentPage * PLAYERS_PER_PAGE);

	return (
		<div className={styles.container}>
			<Breadcrumb
				items={[
					{
						label: 'Home',
						href: '/',
					},
					{
						label: 'Players',
					},
				]}
			/>
			<div className={styles.header}>
				<h1>Players</h1>
				<p className={styles.subtitle}>
					{search
						? `${matches.length} ${matches.length === 1 ? 'player matches' : 'players match'} “${search}”`
						: `${matches.length} players with at least ${MINIMUM_GAMES_FOR_LEADERBOARD} games`}
				</p>
			</div>
			<div className={styles.content}>
				<form action="/players" className={styles.search}>
					<input
						type="search"
						name="q"
						defaultValue={search}
						placeholder="Find any player by name"
						aria-label="Find any player by name"
						className={styles.searchInput}
					/>
					<input type="hidden" name="sort" value={sort.column} />
					{!sort.descending && <input type="hidden" name="dir" value="asc" />}
					<button type="submit" className={styles.searchButton}>
						Search
					</button>
					{search && (
						<a href={buildUrl('', sort)} className={styles.playerLink}>
							Clear
						</a>
					)}
				</form>
				<p className={styles.explanation}>
					<strong>Wins vs expected</strong> compares a player with an average one who had the same number of
					good and evil games, because evil wins more often. ★ marks a gap that luck alone would give about 1
					player in 100, so some stars are still luck.
				</p>
				{rows.length === 0 ? (
					<p className={styles.noPlayers}>No players found</p>
				) : (
					<div className={styles.tableWrapper}>
						<table className={styles.table}>
							<thead>
								<tr>
									<th className={styles.nameColumn}>Player</th>
									{COLUMN_HEADINGS.map(({column, heading}) => (
										<th
											key={column}
											className={styles.numberColumn}
											aria-sort={ariaSort(sort, column)}
										>
											<a
												href={buildUrl(
													search,
													{
														column,
														descending: sort.column === column ? !sort.descending : true,
													},
												)}
												className={styles.sortLink}
											>
												{heading}
												{sort.column === column && (sort.descending ? ' ▼' : ' ▲')}
											</a>
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{rows.map((row) => (
									<tr key={row.record.href}>
										<td className={styles.nameColumn}>
											<a href={row.record.href} className={styles.playerLink}>
												{row.record.name}
											</a>
											{row.record.accountNames.length > 0 && (
												<div className={styles.accountNames}>
													{row.record.accountNames.join(', ')}
												</div>
											)}
										</td>
										<td className={styles.numberColumn}>{row.record.gamesPlayed}</td>
										<td className={styles.numberColumn}>{formatRate(row.winRate)}</td>
										<td className={styles.numberColumn}>
											{formatDifference(row.aboveExpected)}
											{row.unusual && (
												<span title="Luck alone would give a gap this large to about 1 player in 100">
													{' '}
													★
												</span>
											)}
										</td>
										<td className={styles.numberColumn}>{formatRate(row.goodWinRate)}</td>
										<td className={styles.numberColumn}>{formatRate(row.evilWinRate)}</td>
										<td className={styles.numberColumn}>{formatRate(row.approvalRate)}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
				{totalPages > 1 && (
					<nav aria-label="Players pagination" className={styles.pagination}>
						{Array.from(
							{
								length: totalPages,
							},
							(_, index) => index + 1,
						).map((number) => (
							<a
								key={number}
								href={buildUrl(search, sort, number)}
								aria-current={number === currentPage ? 'page' : undefined}
								className={`${styles.pageLink} ${number === currentPage ? styles.currentPage : ''}`}
							>
								{number}
							</a>
						))}
					</nav>
				)}
			</div>
		</div>
	);
}
