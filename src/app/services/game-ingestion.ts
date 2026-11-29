import {db, type Prisma} from '@/db';
import type {Game} from '../models/game';

export class GameIngestionService
{
	async ingestGamesIfNeeded(games: Game[]): Promise<void>
	{
		if (games.length === 0)
		{
			return;
		}

		for (const game of games)
		{
			// oxlint-disable-next-line no-await-in-loop -- games are ingested one at a time so D1 gets one write at a time and the log stays in game order
			await this.ingestGameIfNew(game);
		}

		const lastGameTime = games[0].timeCreated;
		try
		{
			await db.gameIngestionState.upsert(
				{
					where:
					{
						id: 1,
					},
					update:
					{
						lastIngestedGameTime: lastGameTime,
					},
					create:
					{
						id: 1,
						lastIngestedGameTime: lastGameTime,
					},
				},
			);
		}
		catch (error)
		{
			console.error('Failed to update ingestion state:', error);
		}
	}

	private async ingestGameIfNew(game: Game): Promise<void>
	{
		try
		{
			const existingGame = await db.rawGameData.findUnique(
				{
					where:
					{
						firebaseKey: game.id,
					},
				},
			);

			if (!existingGame)
			{
				await db.rawGameData.create(
					{
						data:
						{
							firebaseKey: game.id,
							// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Prisma stores gameJson with JSON.stringify, which accepts every Game (dates become ISO strings); InputJsonObject cannot express Game's passthrough index signature
							gameJson: game as Prisma.InputJsonObject,
							createdAt: new Date(),
						},
					},
				);
				console.log(`Ingested new game: ${game.id}`);
			}
		}
		catch (error)
		{
			console.error(`Failed to ingest game ${game.id}:`, error);
		}
	}
}
