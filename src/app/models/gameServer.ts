/**
 * The deployments games are collected from. Each one is its own Firebase
 * project, so game logs and player accounts are separate per server.
 */
export const GAME_SERVERS =
{
	'georgyo-avalon':
	{
		site: 'avalongame.online',
	},
	'avalon-cool':
	{
		site: 'avalon.cool',
	},
} as const;

export type GameServerId = keyof typeof GAME_SERVERS;

export function isGameServerId(value: string): value is GameServerId
{
	return Object.hasOwn(GAME_SERVERS, value);
}

/** The site name to show for a stored server id, or the id itself if it is not a known server. */
export function gameServerSite(server: string): string
{
	return isGameServerId(server) ? GAME_SERVERS[server].site : server;
}
