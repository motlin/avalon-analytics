import {expect, test} from 'vite-plus/test';
import {isAgentTestGame} from './agent-test-games';

const gameWith = (...names: Array<string | undefined>) => (
{
	players: names.map((name) => (
	{
		name,
	})),
});

test('isAgentTestGame is true only when every player is a known agent name', () =>
{
	expect([
		isAgentTestGame(gameWith('ALICE', 'BOB', 'CAROL')),
		isAgentTestGame(gameWith(' alice ', 'UserOne', 'jimmy')),
		isAgentTestGame(gameWith('ALICE', 'BOB', 'TEST')),
		isAgentTestGame(gameWith('ALICE', undefined)),
		isAgentTestGame(gameWith()),
		isAgentTestGame({}),
	]).toEqual([true, true, false, false, false, false]);
});
