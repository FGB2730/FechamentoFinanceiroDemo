import { Router, type IRouter } from "express";
import { asc } from "drizzle-orm";
import { db, managerialCategoriesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";

const router: IRouter = Router();

router.get("/managerial-categories", requireAuth, async (_req, res): Promise<void> => {
  const rows = await db
    .select({
      id: managerialCategoriesTable.id,
      code: managerialCategoriesTable.code,
      namePt: managerialCategoriesTable.namePt,
      parentId: managerialCategoriesTable.parentId,
      kind: managerialCategoriesTable.kind,
      affectsOperatingResult: managerialCategoriesTable.affectsOperatingResult,
      sortOrder: managerialCategoriesTable.sortOrder,
    })
    .from(managerialCategoriesTable)
    .orderBy(asc(managerialCategoriesTable.sortOrder), asc(managerialCategoriesTable.namePt));
  res.json(rows);
});

export default router;
