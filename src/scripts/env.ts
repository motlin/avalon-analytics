/**
 * Read a machine-specific setting from the environment (set in `.envrc`),
 * exiting with a message that names the variable when it is missing.
 */
export function requireEnv(name: string, purpose: string): string
{
	const value = process.env[name];
	if (!value)
	{
		console.error(`${name} is not set. Add \`export ${name}=<${purpose}>\` to .envrc.`);
		process.exit(1);
	}
	return value;
}
