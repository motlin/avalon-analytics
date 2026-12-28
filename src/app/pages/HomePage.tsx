import styles from './HomePage.module.css';

const LINKS = [
	{
		href: '/games/',
		title: 'Games',
		description: 'Replay any game, vote by vote',
	},
	{
		href: '/players',
		title: 'Players',
		description: 'Find someone and see how they play',
	},
	{
		href: '/findings',
		title: 'Findings',
		description: 'What the games say about Avalon as a whole',
	},
];

export function HomePage()
{
	return (
		<div
			style={
			{
				backgroundColor: '#b2ebf2',
				minHeight: '100vh',
			}}
		>
			<div
				style={
				{
					backgroundColor: '#80deea',
					padding: '16px 30px',
					textAlign: 'center',
				}}
			>
				<h1
					style={
					{
						margin: 0,
						fontSize: '1.5rem',
						fontWeight: 'bold',
					}}
				>
					Avalon Analytics
				</h1>
			</div>
			<div
				style={
				{
					padding: '32px 16px',
					display: 'flex',
					flexDirection: 'column',
					alignItems: 'center',
				}}
			>
				<p
					style={
					{
						fontSize: '1.25rem',
						marginBottom: '24px',
					}}
				>
					Analyze your Avalon game history
				</p>
				<nav className={styles.links}>
					{LINKS.map((link) => (
						<a key={link.href} href={link.href} className={styles.link}>
							<strong>{link.title}</strong>
							{link.description}
						</a>
					))}
				</nav>
			</div>
		</div>
	);
}
