-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TournamentPlayerActionType" ADD VALUE 'ADDON';
ALTER TYPE "TournamentPlayerActionType" ADD VALUE 'BUYIN';
ALTER TYPE "TournamentPlayerActionType" ADD VALUE 'CUSTOM';

-- AlterEnum
ALTER TYPE "ClubXpSource" ADD VALUE 'COSMETIC_PURCHASE';
ALTER TYPE "ClubXpSource" ADD VALUE 'TOURNAMENT_COMPLETED';
ALTER TABLE "LoyaltySettings" ADD COLUMN "tournamentCompletionXp" INTEGER NOT NULL DEFAULT 25;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "lifetimeXp" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Season" ADD COLUMN     "customUnitName" TEXT NOT NULL DEFAULT 'Условная единица',
ADD COLUMN     "factionCount" INTEGER NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "Tournament" ADD COLUMN     "finalTableSize" INTEGER NOT NULL DEFAULT 8;

-- AlterTable
ALTER TABLE "TournamentResult" ADD COLUMN     "factionSlot" INTEGER;

-- AlterTable
ALTER TABLE "TournamentRegistration" ADD COLUMN     "factionSlot" INTEGER;

-- CreateTable
CREATE TABLE "FactionMembership" (
    "seasonId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "slot" INTEGER NOT NULL,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FactionMembership_pkey" PRIMARY KEY ("seasonId","userId")
);

-- CreateTable
CREATE TABLE "CommunityGoal" (
    "id" TEXT NOT NULL,
    "seasonId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slot" INTEGER,
    "metric" TEXT NOT NULL,
    "target" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "published" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommunityGoal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CosmeticItem" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "color" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "CosmeticItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserCosmetic" (
    "userId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "equipped" BOOLEAN NOT NULL DEFAULT false,
    "purchasedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserCosmetic_pkey" PRIMARY KEY ("userId","itemId")
);

-- CreateIndex
CREATE INDEX "FactionMembership_seasonId_slot_idx" ON "FactionMembership"("seasonId", "slot");

-- CreateIndex
CREATE INDEX "CommunityGoal_seasonId_published_idx" ON "CommunityGoal"("seasonId", "published");

-- AddForeignKey
ALTER TABLE "FactionMembership" ADD CONSTRAINT "FactionMembership_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FactionMembership" ADD CONSTRAINT "FactionMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommunityGoal" ADD CONSTRAINT "CommunityGoal_seasonId_fkey" FOREIGN KEY ("seasonId") REFERENCES "Season"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCosmetic" ADD CONSTRAINT "UserCosmetic_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserCosmetic" ADD CONSTRAINT "UserCosmetic_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "CosmeticItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Preserve accrued experience independently from spendable balance.
UPDATE "User" u SET "lifetimeXp" = GREATEST(u."clubXp", COALESCE((
  SELECT SUM(t.amount) FROM "ClubXpTransaction" t WHERE t."userId" = u.id AND t.amount > 0 AND t.source::text <> 'REVERSAL'
), 0));
ALTER TABLE "Season" ADD CONSTRAINT season_faction_count CHECK ("factionCount" IN (2,4));
ALTER TABLE "FactionMembership" ADD CONSTRAINT membership_slot CHECK (slot BETWEEN 0 AND 3);
ALTER TABLE "CommunityGoal" ADD CONSTRAINT goal_valid CHECK (target > 0 AND "endsAt" > "startsAt" AND (slot IS NULL OR slot BETWEEN 0 AND 3));
ALTER TABLE "CosmeticItem" ADD CONSTRAINT cosmetic_valid CHECK (price >= 0 AND kind IN ('FRAME','BACKGROUND','TITLE','BADGE'));
ALTER TABLE "Tournament" ADD CONSTRAINT final_table_size CHECK ("finalTableSize" BETWEEN 2 AND 10);

-- Serialize allocation per season, including new accounts created via Telegram or email.
CREATE FUNCTION connectors_assign_faction(p_season text, p_user text) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE chosen integer; n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('connectors-factions:' || p_season));
  SELECT slot INTO chosen FROM "FactionMembership" WHERE "seasonId" = p_season AND "userId" = p_user;
  IF FOUND THEN RETURN chosen; END IF;
  SELECT "factionCount" INTO n FROM "Season" WHERE id = p_season AND "finalizedAt" IS NULL;
  IF n IS NULL THEN RETURN NULL; END IF;
  SELECT x INTO chosen FROM generate_series(0,n-1) x LEFT JOIN "FactionMembership" m ON m."seasonId" = p_season AND m.slot = x
  GROUP BY x ORDER BY count(m."userId"), x LIMIT 1;
  INSERT INTO "FactionMembership" ("seasonId","userId",slot) VALUES (p_season,p_user,chosen);
  RETURN chosen;
END $$;
CREATE FUNCTION connectors_on_user() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  FOR s IN SELECT id FROM "Season" WHERE "isActive" AND "finalizedAt" IS NULL ORDER BY id LOOP
    PERFORM connectors_assign_faction(s.id, NEW.id);
  END LOOP;
  RETURN NEW;
END $$;
CREATE TRIGGER connectors_user_faction AFTER INSERT ON "User" FOR EACH ROW EXECUTE FUNCTION connectors_on_user();
CREATE FUNCTION connectors_on_season() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE u record;
BEGIN
  IF NEW."isActive" AND NEW."finalizedAt" IS NULL THEN
    FOR u IN SELECT id FROM "User" ORDER BY "createdAt",id LOOP
      PERFORM connectors_assign_faction(NEW.id,u.id);
    END LOOP;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connectors_season_faction AFTER INSERT OR UPDATE OF "isActive" ON "Season" FOR EACH ROW EXECUTE FUNCTION connectors_on_season();

DO $$ DECLARE s record; u record; BEGIN
  FOR s IN SELECT id FROM "Season" WHERE "isActive" AND "finalizedAt" IS NULL LOOP
    FOR u IN SELECT id FROM "User" ORDER BY "createdAt",id LOOP
      PERFORM connectors_assign_faction(s.id,u.id);
    END LOOP;
  END LOOP;
END $$;

-- Snapshot membership at registration; results inherit that snapshot, not a later transfer.
CREATE FUNCTION connectors_tournament_faction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s text;
BEGIN
  SELECT "seasonId" INTO s FROM "Tournament" WHERE id = NEW."tournamentId";
  IF TG_TABLE_NAME = 'TournamentResult' THEN
    SELECT "factionSlot" INTO NEW."factionSlot" FROM "TournamentRegistration"
      WHERE "tournamentId" = NEW."tournamentId" AND "userId" = NEW."userId";
  END IF;
  IF NEW."factionSlot" IS NULL THEN
    NEW."factionSlot" := connectors_assign_faction(s,NEW."userId");
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER connectors_reg_faction BEFORE INSERT ON "TournamentRegistration" FOR EACH ROW EXECUTE FUNCTION connectors_tournament_faction();
CREATE TRIGGER connectors_result_faction BEFORE INSERT ON "TournamentResult" FOR EACH ROW EXECUTE FUNCTION connectors_tournament_faction();
UPDATE "TournamentRegistration" r SET "factionSlot" = m.slot FROM "Tournament" t, "FactionMembership" m WHERE r."tournamentId" = t.id AND m."seasonId" = t."seasonId" AND m."userId" = r."userId" AND t.status::text IN ('UPCOMING','ACTIVE');
-- Completed legacy tournaments have no verified historical faction; keep them unassigned.

INSERT INTO "CosmeticItem" (id,title,kind,color,price) VALUES
 ('frame-gold','Золотая рамка','FRAME','#C5A16B',250),
 ('frame-jade','Нефритовая рамка','FRAME','#397A65',150),
 ('background-wine','Бордовый фон','BACKGROUND','#581E32',300),
 ('title-strateg','Стратег','TITLE','#C5A16B',200),
 ('badge-diamond','Бубна','BADGE','#E2B97B',100);
