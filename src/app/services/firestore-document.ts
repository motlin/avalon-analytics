import {z} from 'zod';

/**
 * 🔥 The Firestore REST API's typed-value encoding. Firestore omits `values`
 * and `fields` for empty arrays and maps, and `fields` for empty documents.
 */
interface FirestoreValue
{
	stringValue?: string;
	integerValue?: string;
	doubleValue?: number;
	booleanValue?: boolean;
	timestampValue?: string;
	arrayValue?:
	{
		values?: FirestoreValue[];
	};
	mapValue?:
	{
		fields?: Record<string, FirestoreValue>;
	};
}

const FirestoreValueSchema: z.ZodType<FirestoreValue> = z.lazy(() =>
	z.object(
		{
			stringValue: z.string().optional(),
			integerValue: z.string().optional(),
			doubleValue: z.number().optional(),
			booleanValue: z.boolean().optional(),
			timestampValue: z.string().optional(),
			arrayValue: z
				.object(
					{
						values: z.array(FirestoreValueSchema).optional(),
					},
				)
				.optional(),
			mapValue: z
				.object(
					{
						fields: z.record(z.string(), FirestoreValueSchema).optional(),
					},
				)
				.optional(),
		},
	),
);

export const FirestoreDocumentSchema = z.object(
	{
		name: z.string(),
		fields: z.record(z.string(), FirestoreValueSchema).optional(),
	},
);

type FirestoreDocument = z.infer<typeof FirestoreDocumentSchema>;

export const FirestoreListResponseSchema = z.object(
	{
		documents: z.array(FirestoreDocumentSchema).optional(),
		nextPageToken: z.string().optional(),
	},
);

function convertFirestoreValue(value: FirestoreValue): unknown
{
	if (value.stringValue !== undefined) return value.stringValue;
	if (value.integerValue !== undefined) return parseInt(value.integerValue);
	if (value.doubleValue !== undefined) return value.doubleValue;
	if (value.booleanValue !== undefined) return value.booleanValue;
	if (value.timestampValue !== undefined)
	{
		const date = new Date(value.timestampValue);
		return {
			_seconds: Math.floor(date.getTime() / 1000),
			_nanoseconds: (date.getTime() % 1000) * 1000000,
		};
	}
	if (value.arrayValue)
	{
		return value.arrayValue.values?.map((element) => convertFirestoreValue(element)) ?? [];
	}
	if (value.mapValue)
	{
		const result: Record<string, unknown> = {};
		for (const [key, fieldValue] of Object.entries(value.mapValue.fields ?? {}))
		{
			result[key] = convertFirestoreValue(fieldValue);
		}
		return result;
	}
	return null;
}

/** The document's fields as plain values, with the document id (the last path segment of its name) as `id`. */
export function convertDocumentToObject(document: FirestoreDocument): Record<string, unknown>
{
	const result: Record<string, unknown> = {};
	result.id = document.name.split('/').pop() ?? '';

	for (const [key, value] of Object.entries(document.fields ?? {}))
	{
		result[key] = convertFirestoreValue(value);
	}

	return result;
}
