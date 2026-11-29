/**
 * The agent test harness plays under fixed display names and mints a fresh
 * anonymous account per run, so the roster is the only stable signal. This
 * mirrors the rule in the avalonlogs fetcher (src/test-games.js).
 */
const AGENT_NAMES = new Set([
	'ALICE',
	'BOB',
	'CAROL',
	'CARL',
	'DAVE',
	'EVE',
	'JIMMY',
	'USERONE',
	'USERTWO',
	'USERTHREE',
	'USERFOUR',
	'USERFIVE',
]);

/**
 * A game is a test game only when every player is an agent. A real game once
 * had a player named TEST, and a real player could share a first name with an
 * agent, so one unrecognized name is enough to keep the game.
 */
export function isAgentTestGame(game: object): boolean
{
	const {players} = game as
	{
		players?: Array<
		{
			name?: unknown;
		}>;
	};
	if (!Array.isArray(players) || players.length === 0)
	{
		return false;
	}
	return players.every(
		(player) => typeof player.name === 'string' && AGENT_NAMES.has(player.name.trim().toUpperCase()),
	);
}
