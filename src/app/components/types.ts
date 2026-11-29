import type {Game as BaseGame, Mission as BaseMission, Player} from '../models/game';

interface Mission extends Omit<BaseMission, 'team'>
{
	team: string[];
	votes: string[];
	evilOnTeam?: string[];
}

interface Proposal
{
	proposer: string;
	team: string[];
	votes: string[];
	state: 'APPROVED' | 'REJECTED' | 'PENDING';
}

interface Game extends BaseGame
{
	missions: Mission[];
	phase?: string;
	currentProposer?: string;
	currentProposalIdx?: number;
	currentMission?: Partial<Mission>;
	currentProposal?: Proposal;
	lastProposal?: Proposal | null;
	hammer?: string;
	roles?: string[];
	missionVotes?: Record<string, boolean>[];
	currentMissionIdx?: number;
}

interface User
{
	name: string;
	stats?:
	{
		games: number;
	};
}

interface Role
{
	name: string;
	team: 'good' | 'evil';
	description: string;
	selected?: boolean;
}

interface Config
{
	roleMap: Record<string, Role>;
	playerList?: string[];
	selectableRoles?: Role[];
	sortList?: (newList: string[]) => void;
}

interface LobbyRole
{
	role?:
	{
		name: string;
		team: string;
		description: string;
	};
	assassin?: boolean;
	sees?: string[];
}

interface Lobby
{
	name?: string;
	role?: LobbyRole;
	game: Game &
	{
		currentMissionIdx?: number;
		currentMission?: Mission;
		currentProposal?:
		{
			team: string[];
			votes: string[];
			state: string;
		};
		currentProposer?: string;
		currentProposalIdx?: number;
		phase?: string;
		roles?: string[];
		missionVotes?: Record<string, boolean>[];
		players?: (string | Player)[];
	};
	admin?:
	{
		name: string;
		playersKicked?: string[];
	};
}

export interface AvalonApi
{
	game: Game;
	user: User;
	lobby: Lobby;
	config: Config;
	isAdmin?: boolean;
	isGameInProgress?: boolean;
	proposeTeam?: (playerList: string[]) => void;
	voteTeam?: (vote: boolean) => Promise<void>;
	doMission?: (vote: boolean) => void;
	assassinate?: (target: string) => Promise<void>;
	startGame?: (options: {inGameLog: boolean}) => Promise<unknown>;
	kickPlayer?: (player: string) => Promise<void>;
	onEvent?: (callback: (event: string, ...args: unknown[]) => void) => () => void;
}

export type AvalonData = AvalonApi;
