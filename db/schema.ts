import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  primaryKey,
} from "drizzle-orm/sqlite-core";

export const studentProfiles = sqliteTable(
  "student_profiles",
  {
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    createdAt: integer("created_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    consentVersion: text("consent_version").notNull(),
    activeWorkspaceId: text("active_workspace_id"),
  },
  (t) => [index("students_last_seen_idx").on(t.lastSeenAt)],
);
export const studentWorkspaces = sqliteTable(
  "student_workspaces",
  {
    userId: text("user_id").notNull(),
    id: text("id").notNull(),
    title: text("title").notNull(),
    phase: text("phase").notNull(),
    state: text("state").notNull(),
    revision: integer("revision").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.id] }),
    index("student_workspaces_updated_idx").on(t.userId, t.updatedAt),
  ],
);

// Aggregate counters only: no student, session, questionnaire or plan identifiers.
export const usageDaily = sqliteTable(
  "usage_daily",
  {
    id: text("id").primaryKey(),
    day: text("day").notNull(),
    kind: text("kind").notNull(),
    stage: text("stage").notNull(),
    channel: text("channel").notNull(),
    outcome: text("outcome").notNull(),
    count: integer("count").notNull().default(0),
    durationMs: integer("duration_ms").notNull().default(0),
    providerCalls: integer("provider_calls").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
  },
  (t) => [index("usage_day_idx").on(t.day)],
);

// First-party website measurements: hashed random IDs, sanitized attribution; no account IDs or form values.
export const websiteAnalyticsMeta = sqliteTable("website_analytics_meta", {
  id: text("id").primaryKey(),
  startedAt: integer("started_at").notNull(),
});
export const websiteViews = sqliteTable(
  "website_views",
  {
    id: text("id").primaryKey(),
    visitId: text("visit_id").notNull(),
    visitorId: text("visitor_id").notNull(),
    path: text("path").notNull(),
    source: text("source").notNull(),
    device: text("device").notNull(),
    country: text("country").notNull(),
    startedAt: integer("started_at").notNull(),
    lastSeenAt: integer("last_seen_at").notNull(),
    activeMs: integer("active_ms").notNull().default(0),
    attributionVersion: integer("attribution_version"),
    referrerUrl: text("referrer_url"),
    landingUrl: text("landing_url"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmTerm: text("utm_term"),
    utmContent: text("utm_content"),
    utmId: text("utm_id"),
    navTalk: integer("nav_talk").notNull().default(0),
    heroTalk: integer("hero_talk").notNull().default(0),
    campusTalk: integer("campus_talk").notNull().default(0),
    universityTalk: integer("university_talk").notNull().default(0),
    packageTalk: integer("package_talk").notNull().default(0),
    closingTalk: integer("closing_talk").notNull().default(0),
    footerContact: integer("footer_contact").notNull().default(0),
    formStart: integer("form_start").notNull().default(0),
    demoClick: integer("demo_click").notNull().default(0),
    emailClick: integer("email_click").notNull().default(0),
    packageChange: integer("package_change").notNull().default(0),
  },
  (t) => [
    index("website_views_started_idx").on(t.startedAt),
    index("website_views_visitor_idx").on(t.visitorId, t.startedAt),
    index("website_views_visit_idx").on(t.visitId),
  ],
);
export const websiteConversions = sqliteTable(
  "website_conversions",
  {
    id: text("id").primaryKey(),
    viewId: text("view_id").notNull(),
    visitId: text("visit_id").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("website_conversions_created_idx").on(t.createdAt),
    index("website_conversions_visit_idx").on(t.visitId),
  ],
);

export const demoProblemReports = sqliteTable(
  "demo_problem_reports",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: text("user_id").notNull(),
    requestId: text("request_id").notNull(),
    email: text("email").notNull(),
    message: text("message").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("demo_problem_request_idx").on(t.userId, t.requestId),
    index("demo_problem_rate_idx").on(t.userId, t.createdAt),
  ],
);

export const feedbackReports = sqliteTable(
  "feedback_reports",
  {
    id: text("id").primaryKey(),
    receiptHash: text("receipt_hash").notNull(),
    payloadHash: text("payload_hash").notNull(),
    sessionHash: text("session_hash").notNull(),
    payload: text("payload").notNull(),
    status: text("status").notNull().default("pending"),
    improve: integer("improve").notNull().default(0),
    reviewNote: text("review_note").notNull().default(""),
    correction: text("correction"),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    reviewedAt: integer("reviewed_at"),
  },
  (t) => [
    index("feedback_expiry_idx").on(t.expiresAt),
    index("feedback_session_idx").on(t.sessionHash, t.createdAt),
  ],
);
export const feedbackReviews = sqliteTable(
  "feedback_reviews",
  {
    id: text("id").primaryKey(),
    reportId: text("report_id").notNull(),
    reviewer: text("reviewer").notNull(),
    status: text("status").notNull(),
    note: text("note").notNull(),
    correction: text("correction"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("feedback_review_report_idx").on(t.reportId)],
);

export const authIdentities = sqliteTable("auth_identities", {
  subject: text("subject").primaryKey(),
  userId: text("user_id").notNull(),
});
export const authSessions = sqliteTable(
  "auth_sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [
    index("auth_session_expiry_idx").on(t.expiresAt),
    index("auth_session_user_idx").on(t.userId),
  ],
);
export const authLimits = sqliteTable(
  "auth_limits",
  {
    id: text("id").primaryKey(),
    count: integer("count").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("auth_limit_expiry_idx").on(t.expiresAt)],
);

export const authPasswordTickets = sqliteTable(
  "auth_password_tickets",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: text("user_id").notNull(),
    email: text("email").notNull(),
    expiresAt: integer("expires_at").notNull(),
  },
  (t) => [index("auth_password_expiry_idx").on(t.expiresAt)],
);

export const universityAccess = sqliteTable(
  "university_access",
  {
    universityId: text("university_id").notNull(),
    emailHash: text("email_hash").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.universityId, t.emailHash] })],
);
export const partnershipInquiries = sqliteTable(
  "partnership_inquiries",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    university: text("university").notNull(),
    message: text("message").notNull(),
    createdAt: integer("created_at").notNull(),
    offerJson: text("offer_json"),
    emailState: text("email_state").notNull().default("not_requested"),
    emailId: text("email_id"),
    emailAttempts: integer("email_attempts").notNull().default(0),
    emailAttemptedAt: integer("email_attempted_at"),
    emailUpdatedAt: integer("email_updated_at"),
    emailError: text("email_error"),
  },
  (t) => [index("partnership_created_idx").on(t.createdAt)],
);

export const serviceEntitlements = sqliteTable("service_entitlements", {
  id: text("id").primaryKey(),
  step: integer("step").notNull().default(0),
  saved: integer("saved").notNull().default(0),
  globalUsed: integer("global_used").notNull().default(0),
  initialMask: integer("initial_mask").notNull().default(0),
  change0: integer("change0").notNull().default(0),
  change1: integer("change1").notNull().default(0),
  change2: integer("change2").notNull().default(0),
  change3: integer("change3").notNull().default(0),
  change4: integer("change4").notNull().default(0),
  workspaceId: text("workspace_id"),
  createdAt: integer("created_at").notNull(),
});
export const serviceActions = sqliteTable(
  "service_actions",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    kind: text("kind").notNull(),
    step: integer("step").notNull(),
    calls: integer("calls").notNull().default(0),
    maxCalls: integer("max_calls").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("service_actions_owner_idx").on(t.owner)],
);
export const serviceCalls = sqliteTable(
  "service_calls",
  {
    id: text("id").primaryKey(),
    actionId: text("action_id").notNull(),
    owner: text("owner").notNull(),
    state: text("state").notNull(),
    response: text("response"),
    status: integer("status"),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("service_calls_owner_idx").on(t.owner)],
);

export const aiReservations = sqliteTable(
  "ai_reservations",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    month: text("month").notNull(),
    cents: integer("cents").notNull(),
  },
  (t) => [index("ai_month_idx").on(t.month), index("ai_owner_idx").on(t.owner)],
);
export const adviserLeases = sqliteTable("adviser_leases", {
  id: text("id").primaryKey(),
  token: text("token").notNull(),
  expiresAt: integer("expires_at").notNull(),
});
export const adviserFailures = sqliteTable("adviser_failures", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  expiresAt: integer("expires_at").notNull(),
});
export const researchEvidenceCache = sqliteTable("research_evidence_cache", {
  id: text("id").primaryKey(),
  payload: text("payload").notNull(),
  expiresAt: integer("expires_at").notNull(),
});
export const testResetArchives = sqliteTable("test_reset_archives", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull(),
  archiveUser: text("archive_user").notNull(),
  archiveOwner: text("archive_owner").notNull(),
  activeWorkspace: text("active_workspace"),
  entitlement: text("entitlement").notNull(),
  freshWorkspace: text("fresh_workspace").notNull(),
  actor: text("actor").notNull(),
  createdAt: integer("created_at").notNull(),
  restoredAt: integer("restored_at"),
  restoreToken: text("restore_token"),
});
