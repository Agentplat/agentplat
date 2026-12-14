import { randomUUID } from "node:crypto";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createOidcAuthProvider } from "../examples/oidc-auth.mjs";

export async function createSyntheticIssuer(memberships) {
  const issuer = "https://identity.example.invalid";
  const audience = "urn:example:rooms";
  const now = new Date("2026-01-01T12:00:00Z");
  const issuedAt = now.getTime() / 1000;
  const keys = new Map();
  let resolveKeys;
  const useKeys = (...ids) => {
    resolveKeys = createLocalJWKSet({
      keys: ids.map((id) => keys.get(id).jwk),
    });
  };
  const createKey = async (kid) => {
    const { publicKey, privateKey } = await generateKeyPair("RS256");
    keys.set(kid, {
      privateKey,
      jwk: { ...(await exportJWK(publicKey)), kid, alg: "RS256", use: "sig" },
    });
  };
  await createKey("initial");
  useKeys("initial");

  return {
    createKey,
    useKeys,
    provider: createOidcAuthProvider({
      issuer,
      audience,
      now: () => now,
      keys: (...args) => resolveKeys(...args),
      findMembership: async ({ subject, clientId }) =>
        memberships.get(`${subject}/${clientId}`),
    }),
    async token(
      subject,
      { kid = "initial", typ = "at+jwt", claims = {} } = {},
    ) {
      return new SignJWT({
        iss: issuer,
        aud: audience,
        sub: subject,
        client_id: "rooms-client",
        iat: issuedAt,
        exp: issuedAt + 300,
        jti: randomUUID(),
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", typ, kid })
        .sign(keys.get(kid).privateKey);
    },
  };
}
