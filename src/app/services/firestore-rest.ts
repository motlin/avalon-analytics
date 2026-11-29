import {type Game, GameSchema, type Stats, StatsSchema} from '../models/game';
import {convertDocumentToObject, FirestoreDocumentSchema, FirestoreListResponseSchema} from './firestore-document';
import {getLocalCacheService} from './local-cache';

interface FirebaseConfiguration
{
	FIREBASE_PROJECT_ID: string;
	FIREBASE_API_KEY: string;
}

class FirestoreRestService
{
	private readonly projectId: string;
	private readonly apiKey: string;
	private readonly baseUrl: string;

	constructor(env: FirebaseConfiguration)
	{
		this.projectId = env.FIREBASE_PROJECT_ID;
		this.apiKey = env.FIREBASE_API_KEY;

		if (!this.projectId || !this.apiKey)
		{
			throw new Error(
				'Missing required Firebase configuration: FIREBASE_PROJECT_ID and FIREBASE_API_KEY must be set',
			);
		}

		console.log('🔍 FirestoreRestService initialized with project:', this.projectId);
		this.baseUrl = `https://firestore.googleapis.com/v1/projects/${this.projectId}/databases/(default)/documents`;
	}

	private validateGame(data: Record<string, unknown>): Game | null
	{
		try
		{
			return GameSchema.parse(data);
		}
		catch (error)
		{
			console.error('Failed to validate game:', data.id, error);
			return null;
		}
	}

	async getGameLogs(
		limitCount = 50,
		pageToken?: string,
	): Promise<
	{
		games: Game[];
		nextPageToken?: string;
	}>
	{
		let url = `${this.baseUrl}/logs?pageSize=${limitCount}&orderBy=timeCreated desc&key=${this.apiKey}`;

		if (pageToken)
		{
			url += `&pageToken=${encodeURIComponent(pageToken)}`;
		}

		try
		{
			const response = await fetch(url);
			if (!response.ok)
			{
				const errorText = await response.text();
				console.error('Firestore API error response:', errorText);
				throw new Error(`Firestore API error: ${response.status}`);
			}

			const data = FirestoreListResponseSchema.parse(await response.json());
			const games: Game[] = [];
			const localCache = getLocalCacheService();

			if (data.documents)
			{
				for (const doc of data.documents)
				{
					const gameData = convertDocumentToObject(doc);
					const game = this.validateGame(gameData);
					if (game)
					{
						games.push(game);
						localCache.cacheGame(game);
					}
				}
			}

			return {
				games,
				nextPageToken: data.nextPageToken,
			};
		}
		catch (error)
		{
			console.error('Failed to fetch game logs:', error);
			throw error;
		}
	}

	async getGameLogById(gameId: string): Promise<Game | null>
	{
		const localCache = getLocalCacheService();

		if (localCache.hasGameCached(gameId))
		{
			const cachedGame = localCache.getCachedGame(gameId);
			if (cachedGame)
			{
				console.log(`Using cached game for ${gameId}`);
				return cachedGame;
			}
		}

		const url = `${this.baseUrl}/logs/${gameId}?key=${this.apiKey}`;

		try
		{
			const response = await fetch(url);
			if (response.status === 404)
			{
				return null;
			}
			if (!response.ok)
			{
				throw new Error(`Firestore API error: ${response.status}`);
			}

			const doc = FirestoreDocumentSchema.parse(await response.json());
			const gameData = convertDocumentToObject(doc);
			const game = this.validateGame(gameData);

			if (game)
			{
				localCache.cacheGame(game);
			}

			return game;
		}
		catch (error)
		{
			console.error('Failed to fetch game by ID:', error);
			throw error;
		}
	}

	async getGamesByPlayerUid(uid: string, limitCount = 50): Promise<Game[]>
	{
		let url = `${this.baseUrl}/logs?pageSize=${limitCount}&orderBy=timeCreated desc&key=${this.apiKey}`;

		try
		{
			const response = await fetch(url);
			if (!response.ok)
			{
				const errorText = await response.text();
				console.error('Firestore API error response:', errorText);
				throw new Error(`Firestore API error: ${response.status}`);
			}

			const data = FirestoreListResponseSchema.parse(await response.json());
			const games: Game[] = [];

			if (data.documents)
			{
				for (const doc of data.documents)
				{
					const gameData = convertDocumentToObject(doc);
					const game = this.validateGame(gameData);
					if (game?.players.some((player) => player.uid === uid))
					{
						games.push(game);
					}
				}
			}

			return games;
		}
		catch (error)
		{
			console.error('Failed to fetch games by player UID:', error);
			throw error;
		}
	}

	async getStats(): Promise<Stats | null>
	{
		const url = `${this.baseUrl}/stats/global?key=${this.apiKey}`;

		try
		{
			const response = await fetch(url);
			if (response.status === 404)
			{
				return null;
			}
			if (!response.ok)
			{
				throw new Error(`Firestore API error: ${response.status}`);
			}

			const doc = FirestoreDocumentSchema.parse(await response.json());
			const statsData = convertDocumentToObject(doc);

			try
			{
				return StatsSchema.parse(statsData);
			}
			catch (error)
			{
				console.error('Failed to validate stats:', error);
				return null;
			}
		}
		catch (error)
		{
			console.error('Failed to fetch stats:', error);
			throw error;
		}
	}
}

// Nothing reads the service yet; constructing it still validates the Firebase configuration at startup.
export function setupFirestoreRestService(env: FirebaseConfiguration): FirestoreRestService
{
	return new FirestoreRestService(env);
}
