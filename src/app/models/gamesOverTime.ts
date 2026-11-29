/**
 * 📈 Games over time, split by how the viewing person relates to each game:
 * their own games, games other known people played, and games among strangers.
 */

/** One game, reduced to when it was played and who was in it. */
interface GamePlayerCounts
{
	createdAt: Date;
	/** Players in the game who are the viewing person. */
	personPlayers: number;
	/** Players in the game who are mapped to any person, the viewing person included. */
	knownPlayers: number;
}

export interface MonthlyGameCounts
{
	/** UTC calendar month, `YYYY-MM`. */
	month: string;
	/** Games the viewing person played in. */
	mine: number;
	/** Games without the viewing person but with at least one known person. */
	known: number;
	/** Games where no player is mapped to a person. */
	unknown: number;
}

function monthOf(date: Date): string
{
	return date.toISOString().slice(0, 7);
}

function monthAfter(month: string): string
{
	const [year, monthNumber] = month.split('-').map(Number);
	// Date.UTC takes a zero-based month, so the one-based month number is already "next month".
	return monthOf(new Date(Date.UTC(year, monthNumber, 1)));
}

/**
 * Count games per UTC month, from the first month with a game through the last,
 * including months in between that had none so the time axis has no holes.
 */
export function countGamesByMonth(games: GamePlayerCounts[]): MonthlyGameCounts[]
{
	const countsByMonth = new Map<string, MonthlyGameCounts>();

	for (const game of games)
	{
		const month = monthOf(game.createdAt);
		const counts = countsByMonth.get(month) ??
		{
			month,
			mine: 0,
			known: 0,
			unknown: 0,
		};
		countsByMonth.set(month, counts);

		if (game.personPlayers > 0)
		{
			counts.mine++;
		}
		else if (game.knownPlayers > 0)
		{
			counts.known++;
		}
		else
		{
			counts.unknown++;
		}
	}

	const months = [...countsByMonth.keys()].toSorted();
	if (months.length === 0)
	{
		return [];
	}

	const lastMonth = months[months.length - 1];
	const result: MonthlyGameCounts[] = [];
	for (let month = months[0]; month <= lastMonth; month = monthAfter(month))
	{
		result.push(
			countsByMonth.get(month) ??
			{
				month,
				mine: 0,
				known: 0,
				unknown: 0,
			},
		);
	}
	return result;
}

interface GamePlayerCountsRow
{
	createdAt: string;
	// COUNT() columns of a raw query can arrive as bigint, depending on the driver adapter.
	personPlayers: number | bigint;
	knownPlayers: number | bigint;
}

/**
 * Load every game with how many of its players are the given person and how
 * many are mapped to any person.
 */
export async function loadGamePlayerCounts(
	personId: string,
	db:
	{
		$queryRawUnsafe: <T>(query: string, ...values: string[]) => Promise<T>;
	},
): Promise<GamePlayerCounts[]>
{
	const rows = await db.$queryRawUnsafe<GamePlayerCountsRow[]>(
		`SELECT r.createdAt AS createdAt,
		        COUNT(CASE WHEN pu.personId = ? THEN 1 END) AS personPlayers,
		        COUNT(pu.uid) AS knownPlayers
		 FROM RawGameData r
		 INNER JOIN PlayerGame pg ON pg.firebaseKey = r.firebaseKey
		 LEFT JOIN PersonUid pu ON pu.uid = pg.playerUid
		 GROUP BY r.firebaseKey`,
		personId,
	);

	return rows.map((row) => (
	{
		createdAt: new Date(row.createdAt),
		personPlayers: Number(row.personPlayers),
		knownPlayers: Number(row.knownPlayers),
	}));
}
