import * as fs from 'fs';
import * as path from 'path';

export const LOGS_DIR = '/Users/craig/projects/avalonlogs/logs';

export interface GameLogFile
{
	/** File name, `<ISO timestamp>_<game code>`, which is also the game's firebaseKey. */
	firebaseKey: string;
	filePath: string;
}

/**
 * List every game log under `logsDir`, which holds one directory per server
 * (`logs/georgyo-avalon/`, `logs/avalon-cool/`), sorted by firebaseKey so the
 * order is chronological across servers.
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
			const serverPath = path.join(logsDir, serverDir.name);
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
					firebaseKey: entry.name,
					filePath: path.join(serverPath, entry.name),
				}));
		})
		.sort((a, b) => a.firebaseKey.localeCompare(b.firebaseKey));
}
