import js from '@eslint/js';
import globals from 'globals';
import { defineConfig } from 'eslint/config';

export default defineConfig([
	{
		ignores: ['node_modules/**', 'sessions/**', 'data/**', 'tmp/**', 'src/**', 'api/**'],
	},
	{
		files: ['**/*.{js,mjs,cjs}'],

		languageOptions: {
			ecmaVersion: 'latest',
			sourceType: 'module',
			globals: {
				...globals.node,
			},
		},

		extends: [js.configs.recommended],

		rules: {
			'no-undef': 'off',
			'no-empty': 'off',
			'no-case-declarations': 'warn',
			'no-async-promise-executor': 'warn',
			'no-useless-escape': 'warn',
			'no-useless-catch': 'warn',
			'no-unused-vars': [
				'warn',
				{
					varsIgnorePattern: '^_',
					argsIgnorePattern: '^_',
				},
			],
		},
	},
]);
