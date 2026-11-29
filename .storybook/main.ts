import type {StorybookConfig} from '@storybook/react-vite';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {mergeConfig} from 'vite-plus';

const storybookDirectory = path.dirname(fileURLToPath(import.meta.url));

const config: StorybookConfig =
{
	stories: ['../src/**/*.stories.@(js|jsx|mjs|ts|tsx)'],
	addons: ['@storybook/addon-docs', '@storybook/addon-onboarding', '@storybook/addon-vitest'],
	framework:
	{
		name: '@storybook/react-vite',
		options: {},
	},
	viteFinal(viteConfig)
	{
		return mergeConfig(
			viteConfig,
			{
				resolve:
				{
					alias:
					{
						'@': path.resolve(storybookDirectory, '../src'),
						'@generated': path.resolve(storybookDirectory, '../generated'),
					},
					dedupe: ['react', 'react-dom'],
				},
				optimizeDeps:
				{
					include: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
					exclude: ['@storybook/react-vite'],
				},
			},
		);
	},
};
export default config;
