import {env} from 'cloudflare:workers';
import type {RequestInfo} from 'rwsdk/worker';
import Achievements from '../../components/Achievements';
import {Breadcrumb} from '../../components/Breadcrumb';
import {CombinedAnnotatedTable} from '../../components/CombinedAnnotatedTable';
import {LocalTimestamp} from '../../components/LocalTimestamp';
import type {AvalonApi} from '../../components/types';
import {type Game, GameSchema} from '../../models/game';
import {getPersonService} from '../../services/person';
import {db, setupDb} from '@/db';

const ROLE_MAP: Record<
	string,
	{
		name: string;
		team: 'good' | 'evil';
		description: string;
	}
> =
{
	MERLIN:
	{
		name: 'MERLIN',
		team: 'good',
		description: 'Sees evil',
	},
	PERCIVAL:
	{
		name: 'PERCIVAL',
		team: 'good',
		description: 'Sees Merlin',
	},
	'LOYAL FOLLOWER':
	{
		name: 'LOYAL FOLLOWER',
		team: 'good',
		description: 'Loyal servant',
	},
	MORGANA:
	{
		name: 'MORGANA',
		team: 'evil',
		description: 'Appears as Merlin',
	},
	ASSASSIN:
	{
		name: 'ASSASSIN',
		team: 'evil',
		description: 'Can assassinate Merlin',
	},
	MORDRED:
	{
		name: 'MORDRED',
		team: 'evil',
		description: 'Hidden from Merlin',
	},
	OBERON:
	{
		name: 'OBERON',
		team: 'evil',
		description: 'Unknown to evil',
	},
	'EVIL MINION':
	{
		name: 'EVIL MINION',
		team: 'evil',
		description: 'Evil servant',
	},
};

function buildAvalonApi(game: Game): AvalonApi
{
	const gameWithStringPlayers =
	{
		...game,
		players: game.players.map((p) => p.name),
	};

	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- AvalonApi['game'] in components/types.ts declares Player objects and per-mission votes, which a finished game log lacks; Achievements only reads player names and the outcome, so the shared type needs loosening before this cast can go
	const avalonGame = gameWithStringPlayers as unknown as AvalonApi['game'] & AvalonApi['lobby']['game'];

	return {
		game: avalonGame,
		user:
		{
			name: '',
		},
		lobby:
		{
			game: avalonGame,
		},
		config:
		{
			roleMap: ROLE_MAP,
		},
	};
}

interface PersonMapping
{
	personId: string;
	personName: string;
}

export async function GameCombined({
	params,
}: RequestInfo<
{
	gameId: string;
}>)
{
	const gameId = params.gameId;
	let game: Game | null = null;
	let error: string | null = null;
	const uidToPersonMap = new Map<string, PersonMapping>();

	try
	{
		await setupDb(env);

		// Load person mappings using the PersonService
		const personService = getPersonService();
		await personService.initialize();

		const allPeople = await personService.getAllPeople();
		for (const person of allPeople)
		{
			for (const uid of person.uids)
			{
				uidToPersonMap.set(
					uid,
					{
						personId: person.id,
						personName: person.name,
					},
				);
			}
		}

		const rawGame = await db.rawGameData.findUnique(
			{
				where:
				{
					firebaseKey: gameId,
				},
			},
		);
		if (rawGame)
		{
			const gameData: unknown =
				typeof rawGame.gameJson === 'string' ? JSON.parse(rawGame.gameJson) : rawGame.gameJson;
			const parsed = GameSchema.safeParse(gameData);
			if (parsed.success)
			{
				game = parsed.data;
			}
			else
			{
				error = 'Failed to parse game data';
			}
		}
	}
	catch (err)
	{
		error = err instanceof Error ? err.message : 'Failed to load game';
	}

	if (error)
	{
		return <div>Error: {error}</div>;
	}

	if (!game)
	{
		return <div>Game not found</div>;
	}

	const avalonApi = buildAvalonApi(game);

	const getWinner = (): 'GOOD' | 'EVIL' | null =>
	{
		if (game.outcome?.winner) return game.outcome.winner === 'GOOD' ? 'GOOD' : 'EVIL';
		if (game.outcome?.state === 'GOOD_WIN') return 'GOOD';
		if (game.outcome?.state === 'EVIL_WIN') return 'EVIL';
		return null;
	};

	const winner = getWinner();
	// oxlint-disable-next-line typescript/prefer-nullish-coalescing -- an empty message must fall through to the reason
	const reason = (game.outcome?.message || game.outcome?.reason) ?? '';

	return (
		<div
			style={
			{
				backgroundColor: '#b2ebf2',
				minHeight: '100vh',
			}}
		>
			<Breadcrumb
				items={[
					{
						label: 'Home',
						href: '/',
					},
					{
						label: 'All Games',
						href: '/games',
					},
					{
						label: 'Annotated Table',
					},
				]}
			/>

			<div
				style={
				{
					backgroundColor: '#80deea',
					padding: '16px 30px',
					textAlign: 'center',
				}}
			>
				<h1
					style={
					{
						margin: 0,
						fontSize: '1.5rem',
						fontWeight: 'bold',
					}}
				>
					Annotated Table
				</h1>
				<div
					style={
					{
						fontSize: '0.875rem',
						marginTop: '8px',
					}}
				>
					<LocalTimestamp isoString={game.timeCreated.toISOString()} />
					{game.timeFinished && (
						<>
							{' '}
							— <LocalTimestamp isoString={game.timeFinished.toISOString()} showDate={false} />
						</>
					)}
				</div>
			</div>

			<div
				style={
				{
					padding: '16px',
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
				}}
			>
				{winner && (
					<h2
						style={
						{
							fontSize: '1.5rem',
							fontWeight: 'bold',
							margin: '16px 0',
						}}
					>
						{winner === 'GOOD' ? 'Good wins!' : 'Evil wins!'}
					</h2>
				)}

				{reason && (
					<p
						style={
						{
							fontSize: '1.25rem',
							fontWeight: 'bold',
							marginBottom: '8px',
						}}
					>
						{reason}
					</p>
				)}

				{game.outcome?.assassinated && (
					<p
						style={
						{
							marginBottom: '16px',
						}}
					>
						{game.outcome.assassinated} was assassinated by{' '}
						{game.outcome.roles?.find((r) => r.assassin)?.name ?? 'The Assassin'}
					</p>
				)}

				<CombinedAnnotatedTable game={game} uidToPersonMap={uidToPersonMap} />

				<Achievements avalon={avalonApi} />
			</div>
		</div>
	);
}
