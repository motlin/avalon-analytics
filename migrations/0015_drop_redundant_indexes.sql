-- Migration: Drop indexes that duplicate a unique index on the same leading column
-- Created: 2026-11-29

-- Person.name and PersonUid.uid each have a unique index already.
DROP INDEX IF EXISTS "Person_name_idx";
DROP INDEX IF EXISTS "PersonUid_uid_idx";
-- PlayerGame's unique index on (playerUid, firebaseKey) serves lookups by playerUid.
DROP INDEX IF EXISTS "PlayerGame_playerUid_idx";
