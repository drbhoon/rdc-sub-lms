-- CreateTable
CREATE TABLE "KaushalSetBQuestion" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "srNo" INTEGER NOT NULL,
    "question" TEXT NOT NULL,
    "group" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KaushalSetBQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "KaushalSetBQuestion_type_idx" ON "KaushalSetBQuestion"("type");

