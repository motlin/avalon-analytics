import {afterEach, expect, test, vi} from 'vite-plus/test';
import {buildInsertSQL} from './game-sql';

afterEach(() =>
{
	vi.restoreAllMocks();
});

test('buildInsertSQL records the server and one PlayerGame row per player uid', () =>
{
	const ids = ['id-1', 'id-2'];
	vi.spyOn(crypto, 'randomUUID').mockImplementation(() => ids.shift() as ReturnType<typeof crypto.randomUUID>);

	const statements = buildInsertSQL(
		{
			server: 'avalon-cool',
			firebaseKey: "2026-08-28T08:30:28.510Z_C'G",
			gameJson:
			{
				players: [
					{
						uid: 'uid-a',
						name: "O'BRIEN",
					},
					{
						name: 'NO UID',
					},
					{
						uid: 'uid-b',
						name: 'BOB',
					},
				],
			},
			createdAt: new Date('2026-08-28T08:30:28.510Z'),
		},
	);

	expect(statements).toEqual([
		`INSERT OR IGNORE INTO "RawGameData" ("firebaseKey", "server", "gameJson", "createdAt") VALUES ('2026-08-28T08:30:28.510Z_C''G', 'avalon-cool', '{"players":[{"uid":"uid-a","name":"O''BRIEN"},{"name":"NO UID"},{"uid":"uid-b","name":"BOB"}]}', '2026-08-28T08:30:28.510Z');`,
		`INSERT OR IGNORE INTO "PlayerGame" ("id", "playerUid", "firebaseKey", "createdAt") VALUES ('id-1', 'uid-a', '2026-08-28T08:30:28.510Z_C''G', '2026-08-28T08:30:28.510Z');`,
		`INSERT OR IGNORE INTO "PlayerGame" ("id", "playerUid", "firebaseKey", "createdAt") VALUES ('id-2', 'uid-b', '2026-08-28T08:30:28.510Z_C''G', '2026-08-28T08:30:28.510Z');`,
	]);
});
