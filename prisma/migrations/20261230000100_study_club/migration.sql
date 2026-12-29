-- AlterTable
ALTER TABLE "Question" ADD COLUMN     "setId" TEXT;

-- AlterTable
ALTER TABLE "Challenge" ADD COLUMN     "setId" TEXT;

-- AlterTable
ALTER TABLE "Competition" ADD COLUMN     "division" TEXT NOT NULL DEFAULT 'OPEN',
ADD COLUMN     "setId" TEXT;

-- AlterTable
ALTER TABLE "CompetitionParticipant" ADD COLUMN     "team" TEXT;

-- CreateTable
CREATE TABLE "StudyEntry" (
    "difficulty" "Difficulty" NOT NULL DEFAULT 'INTERMEDIATE',
    "id" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "topicId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "cards" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudyEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StudyVote" (
    "entryId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "stars" INTEGER NOT NULL,

    CONSTRAINT "StudyVote_pkey" PRIMARY KEY ("entryId","userId")
);

-- CreateIndex
CREATE INDEX "StudyEntry_status_createdAt_idx" ON "StudyEntry"("status", "createdAt");

-- CreateIndex
CREATE INDEX "Question_setId_idx" ON "Question"("setId");

-- AddForeignKey
ALTER TABLE "StudyEntry" ADD CONSTRAINT "StudyEntry_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyEntry" ADD CONSTRAINT "StudyEntry_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "Topic"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyVote" ADD CONSTRAINT "StudyVote_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "StudyEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StudyVote" ADD CONSTRAINT "StudyVote_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
