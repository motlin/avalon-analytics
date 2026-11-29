import {defineConfig} from 'vite-plus';
import {redwood} from 'rwsdk/vite';
import {cloudflare} from '@cloudflare/vite-plugin';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig(
	{
		plugins: [
			cloudflare(
				{
					viteEnvironment:
					{
						name: 'worker',
					},
				},
			),
			redwood(),
			tailwindcss(),
		],
		envPrefix: 'FIREBASE_',
		run:
		{
			tasks:
			{
				check:
				{
					// Formatting belongs to oxfmt-next-line (`pnpm run fmt`); the bundled formatter has no next-line brace style.
					command: 'vp check --no-fmt',
					// Type-aware lint needs the generated Prisma client and Wrangler types.
					dependsOn: ['generate'],
				},
				'test:run':
				{
					command: 'node node_modules/vitest/dist/cli.js run',
					cache:
					{
						input: [
							{
								auto: true,
							},
							'!node_modules/.vitest-cache/**',
						],
						output: [],
					},
				},
			},
		},
		server:
		{
			allowedHosts: process.env['VITE_ALLOWED_HOSTS']?.split(',').filter(Boolean) ?? [],
		},
		resolve:
		{
			alias:
			{
				'@': path.resolve(__dirname, './src'),
				'@generated': path.resolve(__dirname, './generated'),
			},
		},
		build:
		{
			outDir: 'dist',
			rollupOptions:
			{
				output:
				{
					assetFileNames: (assetInfo) =>
					{
						if (assetInfo.name?.endsWith('.css') || assetInfo.name?.endsWith('.wasm'))
						{
							return 'assets/[name][extname]';
						}
						return 'assets/[name]-[hash][extname]';
					},
				},
			},
		},
	},
);
