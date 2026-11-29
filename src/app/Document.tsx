export const Document: React.FC<
{
	children: React.ReactNode;
}> = ({children}) => (
	<html lang="en">
		<head>
			<meta charSet="utf-8" />
			<meta name="viewport" content="width=device-width, initial-scale=1" />
			<title>Avalon Analytics</title>
			<link rel="icon" href="/favicon.ico" sizes="48x48" />
			<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
			<link rel="stylesheet" href="/assets/client.css" />
			<link rel="stylesheet" href="/assets/worker-entry.css" />
			<link rel="modulepreload" href="/src/client.tsx" />
		</head>
		<body>
			<div id="root">{children}</div>
			<script>import("/src/client.tsx")</script>
		</body>
	</html>
);
