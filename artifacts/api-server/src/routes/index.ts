import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import usersRouter from "./users";
import closingRouter from "./closing";
import managerialCategoriesRouter from "./managerialCategories";
import mappingsRouter from "./mappings";
import importsRouter from "./imports";
import commentariesRouter from "./commentaries";
import cashAccountsRouter from "./cashAccounts";
import investmentsRouter from "./investments";
import reconciliationsRouter from "./reconciliations";
import receivablesRouter from "./receivables";
import peopleRouter from "./people";
import cashflowRouter from "./cashflow";
import dashboardRouter from "./dashboard";
import faturamentoRouter from "./faturamento";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(usersRouter);
router.use(closingRouter);
router.use(managerialCategoriesRouter);
router.use(mappingsRouter);
router.use(importsRouter);
router.use(commentariesRouter);
router.use(cashAccountsRouter);
router.use(investmentsRouter);
router.use(reconciliationsRouter);
router.use(receivablesRouter);
router.use(peopleRouter);
router.use(cashflowRouter);
router.use(dashboardRouter);
router.use(faturamentoRouter);

export default router;
