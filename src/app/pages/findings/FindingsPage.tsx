import {env} from 'cloudflare:workers';
import {ApprovalWinChart} from '../../components/ApprovalWinChart';
import {Breadcrumb} from '../../components/Breadcrumb';
import {summarizeLuck} from '../../models/leaderboard';
import {regressApprovalAgainstWins} from '../../models/voteApproval';
import {loadLeaderboard, MINIMUM_GAMES_FOR_LEADERBOARD} from '../../services/leaderboard';
import {db, setupDb} from '@/db';
import styles from '../players/PlayersPage.module.css';

/** Below this many games a player's win rate is mostly noise, so they stay off the approval chart. */
const MINIMUM_GAMES_FOR_APPROVAL_CHART = 50;

export async function FindingsPage()
{
	await setupDb(env);

	const [rows, accounts] = await Promise.all([
		loadLeaderboard(
			{
				column: 'aboveExpected',
				descending: true,
			},
			MINIMUM_GAMES_FOR_LEADERBOARD,
		),
		db.playerStats.findMany(
			{
				where:
				{
					gamesPlayed:
					{
						gte: MINIMUM_GAMES_FOR_APPROVAL_CHART,
					},
				},
			},
		),
	]);
	const luck = summarizeLuck(rows);

	return (
		<div className={styles.container}>
			<Breadcrumb
				items={[
					{
						label: 'Home',
						href: '/',
					},
					{
						label: 'Findings',
					},
				]}
			/>
			<div className={styles.header}>
				<h1>Findings</h1>
				<p className={styles.subtitle}>What the games say about Avalon as a whole</p>
			</div>
			<div className={styles.content}>
				<section className={styles.finding}>
					<h3>Few win rates stand out from luck</h3>
					<p>
						Of the {luck.players} players with at least {MINIMUM_GAMES_FOR_LEADERBOARD} games,{' '}
						{luck.unusual} have results far from what their mix of good and evil games predicts. If everyone
						were equally skilled, chance alone would produce about {luck.expectedByChance}.{' '}
						<a href="/players?sort=aboveExpected" className={styles.playerLink}>
							See who they are
						</a>
					</p>
				</section>
				<ApprovalWinChart
					regression={regressApprovalAgainstWins(accounts)}
					minimumGames={MINIMUM_GAMES_FOR_APPROVAL_CHART}
				/>
			</div>
		</div>
	);
}
