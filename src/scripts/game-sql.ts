import type {GameServerId} from '../app/models/gameServer';

export interface GameInsert
{
	server: GameServerId;
	firebaseKey: string;
	gameJson: object;
	createdAt: Date;
}

export function escapeSQL(str: string): string
{
	return str.replace(/'/g, "''");
}

function extractPlayerUids(game: object): string[]
{
	const {players} = game as
	{
		players?: Array<
		{
			uid?: unknown;
		}>;
	};
	if (!Array.isArray(players))
	{
		return [];
	}
	return players.map((player) => player.uid).filter((uid): uid is string => typeof uid === 'string');
}

/** The statements that store one game: its RawGameData row and a PlayerGame row per player uid. */
export function buildInsertSQL({server, firebaseKey, gameJson, createdAt}: GameInsert): string[]
{
	const key = escapeSQL(firebaseKey);
	const createdAtStr = createdAt.toISOString();

	return [
		`INSERT OR IGNORE INTO "RawGameData" ("firebaseKey", "server", "gameJson", "createdAt") VALUES ('${key}', '${escapeSQL(server)}', '${escapeSQL(JSON.stringify(gameJson))}', '${createdAtStr}');`,
		...extractPlayerUids(gameJson).map(
			(uid) =>
				`INSERT OR IGNORE INTO "PlayerGame" ("id", "playerUid", "firebaseKey", "createdAt") VALUES ('${escapeSQL(crypto.randomUUID())}', '${escapeSQL(uid)}', '${key}', '${createdAtStr}');`,
		),
	];
}
