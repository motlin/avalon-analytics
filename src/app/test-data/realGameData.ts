import gameData from './game-2025-07-16T19:54:25.962Z_VGZ.json';
import sampleGameData from '../../tests/fixtures/game-log-sample.json';
import {GameSchema, type Game} from '../models/game';

// Validate a raw game log and keep only the fields the stories and tests use
function toGame(id: string, rawGame: object): Game
{
	const {players, missions, outcome, options, timeCreated, timeFinished} = GameSchema.parse(
		{
			...rawGame,
			id,
		},
	);
	return {
		id,
		players,
		missions,
		outcome,
		options,
		timeCreated,
		timeFinished,
	};
}

export const realGame: Game = toGame('game-2025-07-16T19:54:25.962Z_VGZ', gameData);

// 6-player sample game from game-log-sample.json
export const sampleGame: Game = toGame('sample-game-6-players', sampleGameData);
