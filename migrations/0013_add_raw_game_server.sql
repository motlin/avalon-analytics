-- Migration: Record which server (Firebase project) each game came from
-- Created: 2026-11-29

-- Every game stored so far came from the upstream avalongame.online deployment.
ALTER TABLE "RawGameData" ADD COLUMN "server" TEXT NOT NULL DEFAULT 'georgyo-avalon';
