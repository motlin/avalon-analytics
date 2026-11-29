# Player statistics plot ideas

Proposals for further per-player plots and statistics, beyond what the app already shows.

## What exists today

- Games over time, split by mine, known people, and strangers (`gamesOverTime.ts`).
- Vote-approval rate against win rate, with a regression line (`voteApproval.ts`).
- Win rates overall, by alignment, by role, and by year (`player-statistics.ts`).
- Loss reasons, Merlin survival, and assassin accuracy tables.
- About 60 behavior predicates with fires, opportunities, and baselines per person (`PersonAnnotationStats`, `GlobalAnnotationBaseline`), including the two weirdness indicators.

## Data available

Each game is stored whole in `RawGameData.gameJson` and parsed by `GameSchema` in `src/app/models/game.ts`.

- `players[]`: name and uid, in seating order. Leadership rotates through this order, which `getHammerPlayer` already relies on.
- `missions[]`: `teamSize`, `failsRequired`, `state`, `numFails`, the final `team`, and every proposal.
- `missions[].proposals[]`: `proposer`, `team`, `votes` (names of the approvers), and `state`.
- `outcome.roles[]`: each player's role and who held the assassin's shot.
- `outcome.votes[]`: per mission, each team member's success or fail card.
- `outcome.state`, `outcome.message`, and `outcome.assassinated`.
- `timeCreated`, `timeFinished`, and `options`.
- `PlayerGame` links uids to games, and `Person` and `PersonUid` merge a person's uids.

Proposals and votes name players by their in-game name, so every plot below joins names to uids through `players[]` of the same game.

## Proposals

Each entry says what the plot shows and what it needs. "Precomputed" means the stored statistics tables are enough. "Game scan" means a pass over `gameJson`, which fits the existing `populate-player-stats` pipeline.

### Skill and results

1. **Win-rate funnel plot.** Every player as a dot, games played on the x-axis and win rate on the y-axis, with Wilson confidence bands around the population rate. Shows who is outside the range that luck explains. Needs `PlayerStats.gamesPlayed` and `wins`, plus `wilsonScoreInterval`. Precomputed.
2. **Rolling win rate.** A line of the player's win rate over their last 50 games, with separate good and evil lines. Shows improvement and slumps that the yearly table hides. Needs `createdAt`, `outcome.state`, and the player's role per game. Game scan.
3. **Win rate by table size.** Bars for 5 through 10 players, split by alignment, against the population rate for each size. Needs `players.length`, the role, and the outcome. Game scan.
4. **Role luck.** Bars of how often the player drew each role against how often the role was available in their games. Explains part of a high or low win rate. Needs `outcome.roles`. `PlayerRoleStats.games` gives the observed side, and the expected side is a game scan.
5. **Team-adjusted rating over time.** An Elo-style rating where each game updates all players on both teams, plotted as a line per player. Corrects win rate for the strength of teammates and opponents. Needs all games in time order with roles and outcomes. Game scan.
6. **Comeback and collapse rates.** For each mission score (such as 0-2 or 2-1), the player's share of games won from there, shown as a small grid. Needs `missions[].state` in order, the role, and the outcome. Game scan.
7. **Streak lengths.** A histogram of the player's win and loss streaks against the distribution from shuffling their own results. Tests whether streaks are more than chance. Needs ordered game results. Game scan.

### Social

1. **Teammate and opponent heatmap.** A person-by-person grid of win rate when two people share an alignment, and a second grid for when they oppose each other. Cells need a minimum game count. Needs `PlayerGame`, `Person`, roles, and outcomes. Game scan.
2. **Trust index.** A scatter with one dot per player: the rate other leaders put them on a team when they are good on the x-axis, and when they are evil on the y-axis. Dots above the diagonal are players who look more trustworthy as evil. Needs `proposals[].team`, `proposer`, and roles. Game scan.
3. **Assassination matrix.** A grid of assassin against Merlin with the hit rate per pair, plus a per-player bar of whom they shoot when they miss. Shows who reads whom. Needs `outcome.assassinated` and `outcome.roles[].assassin`. Game scan.
4. **Who slows the table.** Game duration and proposals per game, averaged over games with and without each player. Needs `timeFinished`, `timeCreated`, and the proposal count. Game scan. Older logs may lack `timeFinished`, so check coverage first.

### Voting

1. **Vote accuracy by mission.** For games played as good, the share of votes that were right (approving all-good teams, rejecting teams with evil), as a line over missions 1 to 5 against the population. Shows who learns during a game. Needs proposal votes, teams, and roles. Game scan.
2. **Information leak.** The gap between the approval rate on all-good teams and on teams with evil, as one bar per role the player has held. A large gap as Merlin is a tell, and the plot can sit next to their assassinated rate. Needs proposal votes, teams, and roles, plus `PlayerMerlinStats`. Game scan.
3. **Approval by proposal number.** The approval rate on proposals 1 through 5 of a mission, against the population curve. Shows who folds early and who holds out to the hammer. Needs proposal index and votes. Game scan.
4. **On-team and off-team approval.** Two bars per player, the approval rate when on the proposed team and when off it, against the population. A simple selfishness index that refines the existing approval regression. Needs proposal teams and votes. Game scan.

### Leading

1. **Proposal cleanliness by mission.** The share of the player's proposals that were all good, as a line over missions 1 to 5, split by their alignment. Needs `proposer`, `team`, and roles. Game scan.
2. **Proposal acceptance.** The share of the player's proposals that the table approved, split by alignment and excluding the forced fifth proposal. Shows whose teams are trusted. Needs `proposer` and proposal `state`. Game scan.
3. **Seat effect.** Win rate by seat distance from the first leader, for the population and per player. Tests whether leading early matters. Needs the `players[]` order and the first proposer. Game scan.

### Evil play

1. **Fail-card rate by mission.** As evil on a mission team, how often the player failed it, as a line over missions 1 to 5 and split by the number of evil players on the team. Extends the "Ducked" predicates into a curve. Needs `outcome.votes`, `missions[].team`, and roles. Game scan.
2. **Getting on teams as evil.** The share of approved teams that included the player when evil, against their own rate when good. Needs `missions[].team` and roles. Game scan.

### Behavior profile

1. **Predicate fingerprint.** A strip of z-scores, one per predicate, showing where the person differs most from the baseline in each direction. Needs `PersonAnnotationStats`, `GlobalAnnotationBaseline`, and `twoProportionZScore`. Precomputed.
2. **Player similarity map.** A two-dimensional projection of every person's predicate-rate vector, so similar play styles sit near each other. Needs the same tables, restricted to people with enough opportunities. Precomputed.

### Activity

1. **When they play.** A weekday-by-hour heatmap of the player's games. Needs `createdAt`. Game scan, or a query on `RawGameData.createdAt` joined to `PlayerGame`.
2. **Session length and fatigue.** Games grouped into sessions by gaps between them, with win rate by position in the session. Shows whether a player fades late at night. Needs `createdAt` and outcomes. Game scan.

## Suggested order

Start with the two precomputed plots, the win-rate funnel and the predicate fingerprint, because they need no new ingestion. Then add the voting plots together, since vote accuracy, information leak, approval by proposal number, and on-team approval all come from one scan that extends `countProposalVotes`.

## Caveats

- Most per-player rates need a minimum number of opportunities, as the approval chart already does with `minimumGames`.
- Roles exist only for finished games, so abandoned games drop out of anything split by alignment.
- Unmapped uids fragment a person's history, so person-level plots are more reliable than uid-level ones.
- `options` rarely records variants such as Lady of the Lake, so plots split by game options would have little data.
