import session, { type SessionOptions, type Store } from "express-session";
import connectPgSimple from "connect-pg-simple";
import { pool } from "@workspace/db";
import { logger } from "./logger";

const PgStore = connectPgSimple(session);

const SESSION_SECRET = process.env["SESSION_SECRET"];

if (!SESSION_SECRET) {
  throw new Error(
    "SESSION_SECRET environment variable is required for the API server.",
  );
}

const isProduction = process.env["NODE_ENV"] === "production";

const store: Store = new PgStore({
  pool,
  tableName: "session",
  createTableIfMissing: false,
  pruneSessionInterval: 60 * 15,
  errorLog: (err: unknown) => logger.error({ err }, "session store error"),
});

export const sessionOptions: SessionOptions = {
  store,
  name: "demo.sid",
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction,
    path: "/",
    maxAge: 1000 * 60 * 60 * 8, // 8h
  },
  proxy: true,
};

export const sessionMiddleware = session(sessionOptions);
