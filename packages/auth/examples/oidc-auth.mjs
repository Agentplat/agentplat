import { AgentPlatError } from "@agentplat/core";
import { jwtVerify } from "jose";

/**
 * Reference resource-server AuthProvider for JWT access tokens. Configure the
 * issuer, API audience, trusted JWKS resolver and live membership directory
 * independently of the request. The directory owns roles and tenant mappings.
 */
export function createOidcAuthProvider({
  issuer,
  audience,
  keys,
  findMembership,
  now,
}) {
  const unauthorized = () =>
    new AgentPlatError(
      "UNAUTHORIZED",
      "A valid API access token and active membership are required",
    );
  return {
    async authenticate(request) {
      const token = /^Bearer ([^\s]+)$/i.exec(
        request.headers.authorization ?? "",
      )?.[1];
      if (!token) throw unauthorized();

      let claims;
      try {
        ({ payload: claims } = await jwtVerify(token, keys, {
          issuer,
          audience,
          typ: "at+jwt",
          algorithms: ["RS256"],
          requiredClaims: ["sub", "exp", "iat", "jti", "client_id"],
          maxTokenAge: "15m",
          currentDate: now?.(),
        }));
      } catch {
        throw unauthorized();
      }
      if (
        typeof claims.sub !== "string" ||
        !claims.sub.trim() ||
        typeof claims.client_id !== "string" ||
        !claims.client_id.trim()
      ) {
        throw unauthorized();
      }

      const membership = await findMembership({
        issuer,
        subject: claims.sub,
        clientId: claims.client_id,
      });
      if (!membership?.active) throw unauthorized();
      return membership.context;
    },
  };
}
