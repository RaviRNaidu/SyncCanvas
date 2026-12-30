import { jwtVerify, errors } from "jose";
import type { Pool } from "pg";
import { z } from "zod";
import type { Account } from "@synccanvas/shared";

export const ISSUER = "synccanvas";
export const AUDIENCE = "synccanvas-api";
export const WS_AUDIENCE = "synccanvas-realtime";
export const SNAPSHOT_AUDIENCE = "synccanvas-snapshots";

export async function verifySession(pool: Pick<Pool, "query">, key: Uint8Array, token: string, audience: string | string[]) {
  return (await verifySessionClaims(pool, key, token, audience))?.account ?? null;
}

export async function verifySessionClaims(pool: Pick<Pool, "query">, key: Uint8Array, token: string, audience: string | string[]) {
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, key, {
      algorithms: ["HS256"], issuer: ISSUER, audience, requiredClaims: ["exp", "sub", "jti"],
    }));
  } catch (error) {
    if (error instanceof errors.JOSEError) return null;
    throw error;
  }
  if (!z.uuid().safeParse(claims.sub).success || !z.uuid().safeParse(claims.jti).success) return null;
  const result = await pool.query<Account & { sessionId: string; colour: string | null }>(`
    SELECT u.id, u.name, u.email, u.avatar_colour AS colour, s.id AS "sessionId"
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE s.id = $1 AND s.user_id = $2 AND s.expires_at > now()
  `, [claims.jti, claims.sub]);
  const account = result.rows[0];
  return account ? { account, claims } : null;
}
