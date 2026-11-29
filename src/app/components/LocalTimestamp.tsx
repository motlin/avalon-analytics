'use client';

import {useSyncExternalStore} from 'react';

interface LocalTimestampProps
{
	isoString: string;
	showDate?: boolean;
	showTime?: boolean;
}

const UTC_OPTIONS: Intl.DateTimeFormatOptions =
{
	timeZone: 'UTC',
};

function formatTimestamp(isoString: string, showDate: boolean, showTime: boolean, utc: boolean): string
{
	const date = new Date(isoString);
	const parts: string[] = [];

	if (showDate)
	{
		parts.push(utc ? date.toLocaleDateString('en-US', UTC_OPTIONS) : date.toLocaleDateString());
	}
	if (showTime)
	{
		parts.push(utc ? date.toLocaleTimeString('en-US', UTC_OPTIONS) : date.toLocaleTimeString());
	}

	return parts.join(' ');
}

// The viewer's locale and time zone never change while the page is open, so there is nothing to subscribe to.
function subscribeToNothing(): () => void
{
	return () =>
	{
	};
}

/**
 * Renders a timestamp in UTC on the server and during hydration, then in the
 * viewer's own locale and time zone once the client has taken over.
 */
export function LocalTimestamp({isoString, showDate = true, showTime = true}: LocalTimestampProps)
{
	const formatted = useSyncExternalStore(
		subscribeToNothing,
		() => formatTimestamp(isoString, showDate, showTime, false),
		() => formatTimestamp(isoString, showDate, showTime, true),
	);

	return <span>{formatted}</span>;
}
