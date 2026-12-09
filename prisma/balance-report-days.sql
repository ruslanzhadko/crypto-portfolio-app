-- CreateTable
CREATE TABLE "BalanceReportDay" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "points" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BalanceReportDay_pkey" PRIMARY KEY ("id")
);
-- CreateIndex
CREATE UNIQUE INDEX "BalanceReportDay_reportId_day_key" ON "BalanceReportDay"("reportId", "day");
-- AddForeignKey
ALTER TABLE "BalanceReportDay" ADD CONSTRAINT "BalanceReportDay_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "BalanceReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
