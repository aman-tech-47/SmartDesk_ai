# Zuno — Google Sign-In

## 1. Overview

Zuno supports **Sign in with Google** with Google Identity Services (GIS) and the ID-token flow.

Google Sign-In is an extra authentication method. It uses the same Zuno access tokens, refresh sessions, logout, silent refresh, workspace RBAC, and user permissions as email/password login.

The integration uses:

- Google Identity Services JavaScript library on the frontend.
- FastAPI endpoint `POST /api/v1/auth/google`.
- Google's official `google-auth` library on the backend to verify the ID token.
- The `user_identities` table to store the stable Google subject identifier (`sub`).

No Google Client Secret is required.

## 2. Authentication Flow

1. A user clicks **Sign in with Google** on the landing page or login page, or **Sign up with Google** on the create account page.
2. The frontend calls `google.accounts.id.initialize` and renders the official Google button with `google.accounts.id.renderButton`.
3. Google opens its native account chooser. Multiple Google accounts are supported.
4. Google returns an ID token credential to the frontend callback.
5. The frontend sends the credential to `POST /api/v1/auth/google`.
6. The backend verifies the ID token with `google.oauth2.id_token.verify_oauth2_token`.
7. The backend checks issuer, audience, signature, expiry, `email_verified`, and `sub`.
8. The backend finds the user by Google `sub`, or creates a new Zuno user and identity record.
9. The backend creates a normal Zuno access token and refresh session.
10. The refresh token is set in the existing HttpOnly cookie (`Path=/api/v1/auth`).
11. The frontend stores the access token in memory, sets the authenticated user in `AuthContext`, and redirects to `/app/dashboard`.

## 3. Frontend

### Files

- `frontend/src/components/auth/GoogleSignInButton.tsx`: loads the GIS script, initializes it, renders the official Google button, handles loading, cancellation, script errors, and busy state.
- `frontend/src/features/auth/LandingPage.tsx`: shows **Sign in with Google** for returning visitors.
- `frontend/src/features/auth/LoginPage.tsx`: shows **Sign in with Google** and keeps the existing email/password form.
- `frontend/src/features/auth/RegisterPage.tsx`: shows **Sign up with Google** and keeps the existing create account form.
- `frontend/src/features/settings/ProfilePage.tsx`: lets a signed-in user link a Google account with the same email.
- `frontend/src/app/AuthContext.tsx`: adds `loginWithGoogle`, using the same token storage and proactive refresh timer as password login.
- `frontend/src/services/authApi.ts`: adds `googleLogin` and `linkGoogle`.
- `frontend/src/services/apiClient.ts`: does not attempt a refresh retry for a failed `/auth/google` login request.
- `frontend/src/styles/global.css`: adds `.auth-divider` and `.google-signin*` styles with responsive spacing.

### Required frontend variable

```env
VITE_GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
```

This is read at runtime from `import.meta.env.VITE_GOOGLE_CLIENT_ID`. It is never hardcoded. If it is empty, the Google button and divider are hidden, and email/password login still works.

### Vite build note

Vite bakes `VITE_*` variables into the production build. Set `VITE_GOOGLE_CLIENT_ID` in the frontend hosting environment (for example Vercel) and redeploy after changing it.

## 4. Backend

### Endpoint: `POST /api/v1/auth/google`

Request:

```json
{
  "credential": "GOOGLE_ID_TOKEN"
}
```

Success response (`200 OK`):

```json
{
  "user": {
    "id": "uuid",
    "full_name": "Google User",
    "email": "google.user@example.com",
    "is_active": true,
    "is_email_verified": true,
    "created_at": "2026-12-21T00:00:00Z"
  },
  "access_token": "zuno-jwt-access-token",
  "token_type": "bearer"
}
```

The endpoint also sets the normal HttpOnly refresh cookie.

Common errors:

| Status | Meaning |
| --- | --- |
| `401` | Invalid, expired, wrong-audience, or unverified Google credential |
| `403` | Existing Google account is deactivated |
| `409` | An email/password account with the same email exists; link it while signed in |
| `422` | Missing or empty credential |
| `429` | Too many Google attempts from this IP |
| `503` | `GOOGLE_CLIENT_ID` is not configured or Google certificates are temporarily unavailable |

### Endpoint: `POST /api/v1/auth/google/link`

Requires the normal `Authorization: Bearer <access_token>` header.

Request body is the same `{ "credential": "..." }`.

Rules:

- The signed-in user must have a verified Zuno account.
- The verified Google email must equal the signed-in Zuno account email.
- A Google `sub` already linked to another Zuno user is rejected with `409`.
- A Zuno account can have one Google identity.
- Linking the same Google identity again is safe and returns success.

### Verification rules

`backend/app/services/google_auth.py` verifies the credential with `google-auth` and a small `httpx` transport adapter. It checks:

- Google signature and certificate chain.
- Google issuer (`accounts.google.com` or `https://accounts.google.com`).
- Audience equals `GOOGLE_CLIENT_ID`.
- Token expiry.
- Valid token structure.
- `email_verified` is the boolean `true`.
- `sub` is a non-empty string.
- `email` is present.

Only identity and profile fields from the verified token are used. Extra fields sent by the frontend are ignored.

### Reused authentication behavior

Google login calls the same internal helpers for:

- `create_access_token` (5-minute JWT).
- Refresh session creation, rotation, reuse detection, and the 30-day absolute cap.
- HttpOnly refresh cookie behavior.
- Logout device-family revocation.
- Email verification state and workspace onboarding.

Google users are created with `is_email_verified=True`, `email_verified_at` set, and a random unusable password hash. No Google password or refresh token is stored.

Rate limiting uses the existing in-memory sliding-window limiter with the client IP and:

```env
GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS=20
GOOGLE_AUTH_RATE_LIMIT_WINDOW_SECONDS=300
```

## 5. Database

### New table: `user_identities`

| Column | Type | Notes |
| --- | --- | --- |
| `id` | UUID | Primary key |
| `user_id` | UUID | FK to `users.id`, `ON DELETE CASCADE`, indexed |
| `provider` | VARCHAR(32) | `google` |
| `provider_subject` | VARCHAR(255) | Stable Google `sub` |
| `provider_email` | VARCHAR(255) | Verified Google email from token |
| `provider_name` | VARCHAR(120) | Profile name from token |
| `avatar_url` | VARCHAR(1024) | Profile picture URL from token |
| `created_at` | timestamptz | Creation time |
| `updated_at` | timestamptz | Last update time |

Constraints:

- Unique `(provider, provider_subject)` prevents duplicate Google accounts.
- Unique `(user_id, provider)` prevents one Zuno user from having multiple identities for the same provider.

### Migration

File: `backend/alembic/versions/d4a7c9e1f2b3_add_user_identities.py`

- Revision: `d4a7c9e1f2b3`
- Down revision: `c8f3a1d6e4b2`
- Upgrade: creates `user_identities`, both unique constraints, and the `user_id` index.
- Downgrade: drops the index and table. Existing users and all other data remain intact. Linked provider identities are lost on downgrade.

## 6. Environment Variables

### Frontend

```env
VITE_GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
```

### Backend

```env
GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
GOOGLE_AUTH_RATE_LIMIT_MAX_REQUESTS=20
GOOGLE_AUTH_RATE_LIMIT_WINDOW_SECONDS=300
```

Both Client ID values must be the same Google OAuth Web Client ID. `GOOGLE_CLIENT_SECRET` is not required.

Placeholder values are in:

- `frontend/.env.example`
- `backend/.env.example`

Never commit real credentials.

## 7. Google Cloud Configuration

1. Open Google Cloud Console and select or create a project.
2. Configure the OAuth consent screen. Add an app name, support email, and developer contact.
3. Go to **APIs & Services → Credentials**.
4. Create an **OAuth client ID** of type **Web application**.
5. Add **Authorized JavaScript origins**:
   - Local: `http://localhost:5173`
   - Production: your frontend HTTPS origin, for example `https://your-zuno-frontend.vercel.app`
6. No extra redirect URI is needed for the GIS ID-token popup flow.
7. Copy the Client ID. Do not copy or use the Client Secret for this flow.

## 8. Local Development Setup

1. Add the Client ID to `frontend/.env`:

   ```env
   VITE_GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
   ```

2. Add the same Client ID to `backend/.env`:

   ```env
   GOOGLE_CLIENT_ID=your-google-web-client-id.apps.googleusercontent.com
   ```

3. Make sure `http://localhost:5173` is an authorized JavaScript origin in Google Cloud.
4. Run the backend and frontend normally.
5. Open `http://localhost:5173/login` and click **Sign in with Google**.
6. If you change the frontend env value, restart the Vite dev server.

Existing local tests do not need real Google credentials. Google verification is mocked in automated tests.

## 9. Production Deployment Setup

1. Set `GOOGLE_CLIENT_ID` on Render.
2. Set `VITE_GOOGLE_CLIENT_ID` on the frontend host and rebuild or redeploy the frontend.
3. Add the production frontend HTTPS origin to Google Cloud **Authorized JavaScript origins**.
4. Confirm the frontend origin is in backend `CORS_ORIGINS`.
5. Use HTTPS in production. The existing refresh cookie uses `Secure` and `SameSite=None` behavior in production, so CORS and cookie settings must stay aligned.
6. Run `alembic upgrade head` as part of the backend release. The new migration revision is `d4a7c9e1f2b3`.

## 10. Account-Linking Behavior

- **New Google user:** a Zuno user and Google identity are created. The user goes through normal workspace onboarding if they have no workspace.
- **Existing Google user:** matched by `(provider="google", provider_subject=sub)`. No duplicate user is created. Normal Zuno tokens are issued.
- **Existing email/password user:** Google login is rejected with `409`. Zuno does not link accounts only because the email matches, which prevents account takeover through email matching.
- **Safe linking:** the user signs in with their password, then links Google from **My Profile** or by calling `POST /api/v1/auth/google/link`. The request must include a valid Zuno access token and a verified Google ID token for the same email.
- **Unlinking:** not implemented in this phase.

## 11. Security Notes

- ID tokens are verified on the backend before any user is created or logged in.
- Frontend-supplied identity fields are ignored.
- Google Client ID is read from environment variables and never hardcoded.
- Full Google ID tokens are not logged. Error logs contain only error class names.
- No Google Client Secret, Google password, or Google refresh token is stored.
- Google login uses the same 5-minute access token and HttpOnly refresh session model as password login.
- The endpoint is rate-limited per client IP.
- The backend enforces verified email and non-empty subject claims.
- Account inventory/email enumeration is limited by safe messages. Existing account conflicts return a clear message that requires the user to sign in with the password first.

## 12. Testing

Automated tests:

- Backend: `backend/app/tests/test_google_auth.py`
  - Successful verification and audience check.
  - Invalid, expired, wrong-audience, wrong-signature, malformed tokens.
  - Unverified email, missing/empty subject, missing/expired expiry.
  - Missing `GOOGLE_CLIENT_ID` configuration.
  - New Google user creation.
  - Existing Google user login without duplicates.
  - Existing email/password account conflict without auto-linking.
  - Authenticated link flow and link conflict cases.
  - JWT and refresh-token issuance, rotation, logout.
  - Workspace RBAC compatibility.
  - Rate limiting.
  - Frontend-supplied profile fields ignored.
- Frontend: `frontend/src/test/GoogleSignIn.test.tsx`
  - Official Google button shown.
  - Successful login redirect to `/app/dashboard`.
  - Loading state and duplicate-submit prevention.
  - Backend rejection error message.
  - Cancelled Google chooser.
  - Script load error.
  - Email/password form remains when Google is not configured.

## 13. Known Limitations

- Google verification is mocked in tests; real Google account login needs manual verification with real Client IDs.
- The Google button depends on the external GIS script. If Google is blocked or offline, the login page shows an error and keeps email/password login available.
- Linking requires the Google email to match the Zuno account email exactly.
- A user can link only one Google identity.
- Migration downgrade removes linked Google identities.
- No Google account unlinking UI is included in this phase.
