import {expect, test} from 'vite-plus/test';
import {secondaryAccountUids} from './person-accounts';

test('secondaryAccountUids keeps one account per person in a game, in the order of the person account list', () =>
{
	const personIdToUids = new Map([
		['person-1', ['uid-old', 'uid-new']],
		['person-2', ['uid-solo']],
	]);
	const uidToPersonId = new Map([
		['uid-old', 'person-1'],
		['uid-new', 'person-1'],
		['uid-solo', 'person-2'],
	]);

	expect(
		{
			bothAccountsSeated: secondaryAccountUids(
				['uid-new', 'uid-stranger', 'uid-solo', 'uid-old'],
				uidToPersonId,
				personIdToUids,
			),
			oneAccountSeated: secondaryAccountUids(['uid-new', 'uid-solo'], uidToPersonId, personIdToUids),
		},
	).toEqual(
		{
			bothAccountsSeated: new Set(['uid-new']),
			oneAccountSeated: new Set(),
		},
	);
});
