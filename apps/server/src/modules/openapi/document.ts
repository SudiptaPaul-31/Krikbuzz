// GET /api/openapi.json (API.md §1): OpenAPI 3.1, built from the same zod schemas the routes
// validate with, so the document can't drift from what the server accepts. Bodies and queries
// are described by their input side (what a client sends); responses by the shared response
// schemas where one exists. The route table here is also what the cross-cutting contract tests
// walk (TESTING §6.3), and a test checks every route in it is mounted.
import {
  AdminUsersQuery,
  AdminUsersResponse,
  AskBody,
  AskResponse,
  AuthResponse,
  BallsQuery,
  ChatBody,
  ChatMessage,
  ChangePasswordBody,
  ChatPageQuery,
  CreatePredictionBody,
  DeleteMeBody,
  GoogleSessionResponse,
  ProvidersResponse,
  SecurityResponse,
  TwoFactorDisableBody,
  TwoFactorEnableBody,
  TwoFactorEnableResponse,
  TwoFactorSetupBody,
  TwoFactorSetupResponse,
  ErrorEnvelope,
  ForecastBody,
  ResultsQuery,
  InningsSummary,
  LeaderboardQuery,
  LoginBody,
  MeResponse,
  MyPredictionsQuery,
  Prediction,
  PushSubscribeBody,
  PushUnsubscribeBody,
  SignupBody,
  SimulateBody,
  SummaryQuery,
  UpdateMeBody,
} from '@krikbuzz/shared';
import { z } from 'zod';

export type Access = 'public' | 'optional' | 'user' | 'admin' | 'admin-or-health-token';

export interface RouteDoc {
  method: 'get' | 'post' | 'patch' | 'delete';
  /** Express style (`:id`); converted to `{id}` in the document. */
  path: string;
  access: Access;
  summary: string;
  body?: z.ZodType;
  query?: z.ZodType;
  /** Success status and, when the shared package has one, its schema. */
  ok: { status: number; schema?: z.ZodType; description?: string };
}

export const ROUTES: readonly RouteDoc[] = [
  {
    method: 'get',
    path: '/health',
    access: 'public',
    summary: 'Liveness: exactly {"status":"ok"}',
    ok: { status: 200, schema: z.strictObject({ status: z.literal('ok') }) },
  },
  {
    method: 'get',
    path: '/health/details',
    access: 'admin-or-health-token',
    summary: 'Dependency and runtime status',
    ok: {
      status: 200,
      description: 'Runtime status (API §4.1); 503 with the same body when a dependency is down',
    },
  },
  {
    method: 'post',
    path: '/auth/signup',
    access: 'public',
    summary: 'Create a fan account',
    body: SignupBody,
    ok: { status: 201, schema: AuthResponse },
  },
  {
    method: 'post',
    path: '/auth/guest',
    access: 'public',
    summary: 'Create a guest fan account and get its token (no body)',
    ok: { status: 201, schema: AuthResponse },
  },
  {
    method: 'post',
    path: '/auth/login',
    access: 'public',
    summary: 'Get a token',
    body: LoginBody,
    ok: { status: 200, schema: AuthResponse },
  },
  {
    method: 'get',
    path: '/auth/me',
    access: 'user',
    summary: 'Current user',
    ok: { status: 200, schema: MeResponse },
  },
  {
    method: 'patch',
    path: '/auth/me',
    access: 'user',
    summary: 'Change your display name',
    body: UpdateMeBody,
    ok: { status: 200, schema: MeResponse },
  },
  {
    method: 'post',
    path: '/auth/password',
    access: 'user',
    summary: 'Change your password; signs out every other device',
    body: ChangePasswordBody,
    ok: { status: 200, schema: AuthResponse },
  },
  {
    method: 'post',
    path: '/auth/logout-all',
    access: 'user',
    summary: 'Sign out everywhere, this device included',
    ok: { status: 204 },
  },
  {
    method: 'delete',
    path: '/auth/me',
    access: 'user',
    summary: 'Delete your account',
    body: DeleteMeBody,
    ok: { status: 204 },
  },
  {
    method: 'get',
    path: '/auth/security',
    access: 'user',
    summary: 'Your sign-in methods and two-step sign-in state',
    ok: { status: 200, schema: SecurityResponse },
  },
  {
    method: 'post',
    path: '/auth/2fa/setup',
    access: 'user',
    summary: 'Start two-step sign-in: a new authenticator secret (password accounts)',
    body: TwoFactorSetupBody,
    ok: { status: 200, schema: TwoFactorSetupResponse },
  },
  {
    method: 'post',
    path: '/auth/2fa/enable',
    access: 'user',
    summary: 'Confirm with a first code; returns 8 single-use recovery codes, shown once',
    body: TwoFactorEnableBody,
    ok: { status: 200, schema: TwoFactorEnableResponse },
  },
  {
    method: 'post',
    path: '/auth/2fa/disable',
    access: 'user',
    summary: 'Turn two-step sign-in off (password and a code)',
    body: TwoFactorDisableBody,
    ok: { status: 204 },
  },
  {
    method: 'get',
    path: '/auth/providers',
    access: 'public',
    summary: 'Which extra sign-in methods are set up',
    ok: { status: 200, schema: ProvidersResponse },
  },
  {
    method: 'get',
    path: '/auth/google/start',
    access: 'public',
    summary: 'Redirect to Google (state and PKCE in a short-lived cookie); 404 when not set up',
    ok: { status: 302, description: 'Redirect to accounts.google.com' },
  },
  {
    method: 'get',
    path: '/auth/google/callback',
    access: 'public',
    summary:
      "Google's redirect back; sets a 2-minute hand-over cookie and redirects to /auth/google",
    ok: { status: 302, description: 'Redirect to /auth/google, or /login?error=… on failure' },
  },
  {
    method: 'post',
    path: '/auth/google/session',
    access: 'public',
    summary: 'Swap the hand-over cookie for a token',
    ok: { status: 200, schema: GoogleSessionResponse },
  },
  {
    method: 'get',
    path: '/passwords/range/:prefix',
    access: 'public',
    summary: 'Breached-password hash suffixes for a 5-hex SHA-1 prefix (k-anonymity), as text',
    ok: { status: 200, description: 'text/plain lines SUFFIX:COUNT' },
  },
  {
    method: 'get',
    path: '/admin/users',
    access: 'admin',
    summary: 'List accounts, newest first',
    query: AdminUsersQuery,
    ok: { status: 200, schema: AdminUsersResponse },
  },
  {
    method: 'delete',
    path: '/admin/users/:id',
    access: 'admin',
    summary: 'Delete a fan account (never an admin or yourself)',
    ok: { status: 204 },
  },
  {
    method: 'get',
    path: '/matches',
    access: 'public',
    summary: 'List matches',
    ok: { status: 200, description: 'Matches (API §4.3)' },
  },
  {
    method: 'get',
    path: '/matches/:id',
    access: 'public',
    summary: 'Match, live state, predictable overs',
    ok: { status: 200, description: 'Match detail (API §4.3)' },
  },
  {
    method: 'get',
    path: '/matches/:id/balls',
    access: 'public',
    summary: 'Ball replay by seq',
    query: BallsQuery,
    ok: { status: 200, description: 'A page of balls (API §4.3)' },
  },
  {
    method: 'post',
    path: '/matches/:id/predictions',
    access: 'user',
    summary: 'Predict an over',
    body: CreatePredictionBody,
    ok: { status: 201, schema: z.object({ prediction: Prediction }) },
  },
  {
    method: 'get',
    path: '/matches/:id/predictions/me',
    access: 'user',
    summary: 'My predictions',
    query: MyPredictionsQuery,
    ok: { status: 200, schema: z.object({ predictions: z.array(Prediction) }) },
  },
  {
    method: 'get',
    path: '/matches/:id/forecast',
    access: 'optional',
    summary: 'Fan forecast for the current game: real vote counts per team',
    ok: { status: 200, description: 'Forecast (API §4.12)' },
  },
  {
    method: 'post',
    path: '/matches/:id/forecast',
    access: 'user',
    summary: 'Back a team to win the current game (first innings only)',
    body: ForecastBody,
    ok: { status: 200, description: 'Forecast (API §4.12); 409 FORECAST_CLOSED after innings 1' },
  },
  {
    method: 'get',
    path: '/matches/:id/results',
    access: 'public',
    summary: 'Results of the games before the current one, newest first',
    query: ResultsQuery,
    ok: { status: 200, description: '{ results: GameResultCard[] } (API §4.13)' },
  },
  {
    method: 'get',
    path: '/matches/:id/leaderboard',
    access: 'optional',
    summary: 'Leaderboard',
    query: LeaderboardQuery,
    ok: { status: 200, description: 'Leaderboard (API §4.5)' },
  },
  {
    method: 'post',
    path: '/matches/:id/chat',
    access: 'user',
    summary: 'Send a chat message',
    body: ChatBody,
    ok: { status: 201, schema: z.object({ message: ChatMessage }) },
  },
  {
    method: 'get',
    path: '/matches/:id/chat',
    access: 'public',
    summary: 'Recent chat',
    query: ChatPageQuery,
    ok: { status: 200, schema: z.object({ messages: z.array(ChatMessage) }) },
  },
  {
    method: 'post',
    path: '/matches/:id/ask',
    access: 'user',
    summary: 'Ask the match',
    body: AskBody,
    ok: { status: 200, schema: AskResponse },
  },
  {
    method: 'get',
    path: '/matches/:id/summary',
    access: 'public',
    summary: 'AI innings summary',
    query: SummaryQuery,
    ok: { status: 200, schema: InningsSummary },
  },
  {
    method: 'post',
    path: '/matches/:id/simulate',
    access: 'admin',
    summary: 'Control the simulator',
    body: SimulateBody,
    ok: { status: 200, description: 'Simulator status (API §4.9)' },
  },
  {
    method: 'post',
    path: '/push/subscribe',
    access: 'user',
    summary: 'Register for wicket push',
    body: PushSubscribeBody,
    ok: { status: 201, description: '201 for a new subscription, 200 for one already stored' },
  },
  {
    method: 'delete',
    path: '/push/subscribe',
    access: 'user',
    summary: 'Unregister',
    body: PushUnsubscribeBody,
    ok: { status: 204 },
  },
  {
    method: 'get',
    path: '/push/public-key',
    access: 'public',
    summary: 'VAPID public key',
    ok: { status: 200, schema: z.object({ publicKey: z.string() }) },
  },
  {
    method: 'get',
    path: '/openapi.json',
    access: 'public',
    summary: 'This document',
    ok: { status: 200, description: 'OpenAPI 3.1' },
  },
];

const json = (schema: z.ZodType, io: 'input' | 'output') =>
  z.toJSONSchema(schema, { io, unrepresentable: 'any', target: 'draft-2020-12' });

/** Query parameters from an object schema's input side. */
function parameters(route: RouteDoc) {
  const params: object[] = [...route.path.matchAll(/:(\w+)/g)].map((m) => ({
    name: m[1],
    in: 'path',
    required: true,
    schema: { type: 'string' },
  }));
  if (route.query) {
    const s = json(route.query, 'input') as {
      properties?: Record<string, object>;
      required?: string[];
    };
    for (const [name, schema] of Object.entries(s.properties ?? {})) {
      params.push({ name, in: 'query', required: s.required?.includes(name) ?? false, schema });
    }
  }
  return params;
}

const security = (access: Access) =>
  access === 'user' || access === 'admin'
    ? [{ bearer: [] }]
    : access === 'optional'
      ? [{}, { bearer: [] }]
      : access === 'admin-or-health-token'
        ? [{ bearer: [] }, { healthToken: [] }]
        : [];

let cached: string | null = null;

/** The document as a string, built once. */
export function openApiJson(version: string): string {
  if (cached) return cached;
  const errorRef = { $ref: '#/components/schemas/ErrorEnvelope' };
  const paths: Record<string, Record<string, object>> = {};
  for (const r of ROUTES) {
    const key = `/api${r.path.replace(/:(\w+)/g, '{$1}')}`;
    const responses: Record<string, object> = {
      [r.ok.status]: {
        description: r.ok.description ?? 'Success',
        ...(r.ok.schema
          ? { content: { 'application/json': { schema: json(r.ok.schema, 'output') } } }
          : {}),
      },
      default: {
        description: 'Error (API §6)',
        content: { 'application/json': { schema: errorRef } },
      },
    };
    (paths[key] ??= {})[r.method] = {
      summary: r.summary,
      'x-access': r.access,
      security: security(r.access),
      parameters: parameters(r),
      ...(r.body
        ? {
            requestBody: {
              required: true,
              content: { 'application/json': { schema: json(r.body, 'input') } },
            },
          }
        : {}),
      responses,
    };
  }
  cached = JSON.stringify({
    openapi: '3.1.0',
    info: {
      title: 'Krikbuzz Live API',
      version,
      description:
        'Contract in API.md. The live feed is a WebSocket at /ws (API §5), not listed here.',
    },
    servers: [{ url: '/' }],
    paths,
    components: {
      schemas: { ErrorEnvelope: json(ErrorEnvelope, 'output') },
      securitySchemes: {
        bearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        healthToken: { type: 'apiKey', in: 'header', name: 'X-Health-Token' },
      },
    },
  });
  return cached;
}
