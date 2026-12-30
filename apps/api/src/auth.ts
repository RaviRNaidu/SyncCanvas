import { randomUUID } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { Router } from "express";
import type { CookieOptions, Request, Response } from "express";
import { SignJWT } from "jose";
import type { Pool } from "pg";
import { ISSUER, AUDIENCE, WS_AUDIENCE, verifySession } from "./session.js";
import { LoginInputSchema, RegisterInputSchema } from "@synccanvas/shared";
import type { Account } from "@synccanvas/shared";
import { inTransaction } from "./db/transaction.js";
import { HttpError, parseInput } from "./http.js";

const COOKIE = "synccanvas_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const COST = 12;
type Database = Pick<Pool, "query">;

function requestToken(request: Request): string | undefined {
  const authorization = request.get("authorization");
  if (authorization !== undefined) {
    const bearer = /^Bearer (\S+)$/i.exec(authorization)?.[1];
    if (!bearer) throw new HttpError(401, "Invalid authorization header.");
    return bearer;
  }
  const prefix = `${COOKIE}=`;
  return request.get("cookie")?.split(";").map((entry) => entry.trim())
    .find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
}

export function createAuth(pool: Pool, jwtSecret: string | undefined, secureCookie: boolean) {
  const key = new TextEncoder().encode(jwtSecret ?? "");
  const cookie: CookieOptions = { httpOnly: true, sameSite: "lax", secure: secureCookie, path: "/" };
  const router = Router();
  let dummyHash: Promise<string> | undefined;

  function signingKey() {
    if (key.byteLength < 32) throw new HttpError(503, "Authentication is not configured.");
    return key;
  }

  async function issue(user: Account, db: Database) {
    const sessionId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(user.id).setJti(sessionId)
      .setIssuedAt().setExpirationTime(expires).sign(signingKey());
    await db.query("DELETE FROM auth_sessions WHERE expires_at <= now()");
    await db.query("INSERT INTO auth_sessions (id, user_id, expires_at) VALUES ($1, $2, $3)", [
      sessionId, user.id, new Date(expires * 1000),
    ]);
    return token;
  }

  async function identity(request: Request) {
    const token = requestToken(request);
    if (!token) return null;

    const account = await verifySession(pool, signingKey(), token, AUDIENCE);
    if (!account && request.get("authorization") !== undefined) {
      throw new HttpError(401, "Invalid or expired session.");
    }
    return account;
  }

  async function requireUser(request: Request) {
    const account = await identity(request);
    if (!account) throw new HttpError(401, "Sign in to continue.");
    return account;
  }

  function sendSession(response: Response, status: number, user: Account, token: string) {
    response.cookie(COOKIE, token, { ...cookie, maxAge: SESSION_SECONDS * 1000 })
      .status(status).json({ user, token });
  }

  router.post("/register", async (request, response) => {
    const { name, email, password } = parseInput(RegisterInputSchema, request.body);
    signingKey();
    const passwordHash = await hash(password, COST);
    const session = await inTransaction(pool, async (db) => {
      const result = await db.query<Account>(`
        INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
        ON CONFLICT (email) DO NOTHING RETURNING id, name, email
      `, [name, email, passwordHash]);
      const user = result.rows[0];
      if (!user) throw new HttpError(409, "An account already uses this email.");
      return { user, token: await issue(user, db) };
    });
    sendSession(response, 201, session.user, session.token);
  });

  router.post("/login", async (request, response) => {
    const { email, password } = parseInput(LoginInputSchema, request.body);
    signingKey();
    const result = await pool.query<Account & { password_hash: string }>(
      "SELECT id, name, email, password_hash FROM users WHERE email = $1", [email],
    );
    const found = result.rows[0];
    const digest = found?.password_hash ?? await (dummyHash ??= hash(randomUUID(), COST));
    if (!(await compare(password, digest)) || !found) throw new HttpError(401, "Email or password is incorrect.");
    const { id, name } = found;
    const user = { id, name, email };
    sendSession(response, 200, user, await issue(user, pool));
  });

  router.post("/logout", async (request, response) => {
    const account = await identity(request);
    if (account) await pool.query("DELETE FROM auth_sessions WHERE id = $1", [account.sessionId]);
    response.clearCookie(COOKIE, cookie).status(204).end();
  });

  router.get("/me", async (request, response) => {
    const { id, name, email } = await requireUser(request);
    response.json({ user: { id, name, email } });
  });

  router.post("/realtime-token", async (request, response) => {
    const user = await requireUser(request);
    const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuer(ISSUER).setAudience(WS_AUDIENCE).setSubject(user.id).setJti(user.sessionId)
      .setIssuedAt().setExpirationTime("2m").sign(signingKey());
    response.json({ token });
  });

  return { router, identity, requireUser };
}

export type Auth = ReturnType<typeof createAuth>;
