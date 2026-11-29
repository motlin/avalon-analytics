-- Migration: Count each player's team-proposal votes and approvals
-- Created: 2026-11-29

-- Existing rows read as zero votes until populate-player-stats recomputes them.
ALTER TABLE "PlayerStats" ADD COLUMN "proposalVotes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PlayerStats" ADD COLUMN "proposalApprovals" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PersonStats" ADD COLUMN "proposalVotes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PersonStats" ADD COLUMN "proposalApprovals" INTEGER NOT NULL DEFAULT 0;
