/**
 * The accounts in one game that must not be counted for their person, because
 * the same person is also seated under an earlier account.
 *
 * A person can hold several accounts, and occasionally two of them sit in the
 * same game. Per-person statistics count each game once, using the first
 * account in the person's account list, which is the same account
 * `calculatePersonStats` uses.
 */
export function secondaryAccountUids(
	gameUids: string[],
	uidToPersonId: Map<string, string>,
	personIdToUids: Map<string, string[]>,
): Set<string>
{
	const seated = new Set(gameUids);
	const secondary = new Set<string>();

	for (const uid of gameUids)
	{
		const personId = uidToPersonId.get(uid);
		if (personId === undefined) continue;

		const primary = (personIdToUids.get(personId) ?? []).find((candidate) => seated.has(candidate));
		if (primary !== undefined && primary !== uid)
		{
			secondary.add(uid);
		}
	}

	return secondary;
}
