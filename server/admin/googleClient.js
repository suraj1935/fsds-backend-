"use strict";

// The real Google client. Tests replace it with a stub, so no test touches the network.
// exchange() swaps the one-time code (with the PKCE verifier) for an ID token and verifies its signature,
// issuer, audience and expiry. The caller then re-checks nonce and email_verified itself.
function createGoogleClient({ clientId, clientSecret }) {
  const { OAuth2Client } = require("google-auth-library");
  return {
    async exchange({ code, codeVerifier, redirectUri }) {
      const client = new OAuth2Client(clientId, clientSecret, redirectUri);
      const { tokens } = await client.getToken({ code, codeVerifier, redirect_uri: redirectUri });
      if (!tokens || !tokens.id_token) throw new Error("no_id_token");
      const ticket = await client.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      return ticket.getPayload();
    },
  };
}

module.exports = { createGoogleClient };
