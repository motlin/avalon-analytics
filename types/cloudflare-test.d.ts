// The subset of @cloudflare/vitest-plugin's `cloudflare:test` module the tests use.
declare module 'cloudflare:test'
{
	export interface D1Migration
	{
		name: string;
		queries: string[];
	}

	/** The test worker's bindings: wrangler.test.jsonc plus the migrations vitest.config.ts passes in. */
	export const env: Env &
	{
		TEST_MIGRATIONS: D1Migration[];
	};
	export function applyD1Migrations(db: D1Database, migrations: D1Migration[]): Promise<void>;
}
