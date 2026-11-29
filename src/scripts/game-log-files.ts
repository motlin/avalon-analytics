import * as fs from 'fs';
import * as path from 'path';
import {isGameServerId, type GameServerId} from '../app/models/gameServer';

export interface GameLogFile
{
	/** The server directory the log was found in. */
	server: GameServerId;
	/** File name, `<ISO timestamp>_<game code>`, which is also the game's firebaseKey. */
	firebaseKey: string;
	filePath: string;
}

/**
 * List every game log under `logsDir`, which holds one directory per server
 * (`logs/georgyo-avalon/`, `logs/avalon-cool/`), sorted by firebaseKey so the
 * order is chronological across servers. A directory that is not a known
 * server is an error, so a new server cannot be imported unlabelled.
 */
export function listGameLogFiles(logsDir: string): GameLogFile[]
{
	const isVisible = (entry: fs.Dirent) => !entry.name.startsWith('.');

	return fs
		.readdirSync(
			logsDir,
			{
				withFileTypes: true,
			},
		)
		.filter((entry) => isVisible(entry) && entry.isDirectory())
		.flatMap((serverDir) =>
		{
			const server = serverDir.name;
			if (!isGameServerId(server))
			{
				throw new Error(`Unknown server directory ${path.join(logsDir, server)}; add it to GAME_SERVERS.`);
			}
			const serverPath = path.join(logsDir, server);
			return fs
				.readdirSync(
					serverPath,
					{
						withFileTypes: true,
					},
				)
				.filter((entry) => isVisible(entry) && entry.isFile())
				.map((entry) => (
				{
					server,
					firebaseKey: entry.name,
					filePath: path.join(serverPath, entry.name),
				}));
		})
		.sort((a, b) => a.firebaseKey.localeCompare(b.firebaseKey));
}
