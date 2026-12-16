import { sql } from 'drizzle-orm';
import {
  bigint,
  integer,
  pgTable,
  primaryKey,
  serial,
  text,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const organizationalUnits = pgTable('organizational_units', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  unitType: text('unit_type').notNull(), // 'DPD' | 'DPC'
  parentUnitId: integer('parent_unit_id'),
  status: text('status').notNull().default('aktif'),
  isPublicVisible: integer('is_public_visible').notNull().default(1),
  isDummy: integer('is_dummy').notNull().default(0),
  addressPlaceholder: text('address_placeholder'),
  contactPlaceholder: text('contact_placeholder'),
  description: text('description'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const leadershipPeriods = pgTable('leadership_periods', {
  id: serial('id').primaryKey(),
  unitId: integer('unit_id').references(() => organizationalUnits.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  status: text('status').notNull().default('draft'),
  notes: text('notes'),
  isPlaceholder: integer('is_placeholder').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  createdBy: integer('created_by'),
});

export const roles = pgTable('roles', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  isSystem: integer('is_system').notNull().default(1),
  isApproverOfficial: integer('is_approver_official').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const permissions = pgTable('permissions', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  module: text('module').notNull(),
  action: text('action').notNull(),
  description: text('description').notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: integer('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]
);

export const members = pgTable('members', {
  id: serial('id').primaryKey(),
  internalCode: text('internal_code').notNull().unique(),
  officialNumberPlaceholder: text('official_number_placeholder'),
  fullName: text('full_name').notNull(),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  membershipStatus: text('membership_status').notNull().default('aktif'),
  joinDate: text('join_date'),
  emailPrivate: text('email_private'),
  phonePrivate: text('phone_private'),
  addressPrivate: text('address_private'),
  jobPosition: text('job_position'),
  kedudukan: text('kedudukan'),
  birthDate: text('birth_date'),
  workUnit: text('work_unit'),
  isPublicProfile: integer('is_public_profile').notNull().default(0),
  publicDisplayName: text('public_display_name'),
  publicBio: text('public_bio'),
  avatarDataUrl: text('avatar_data_url'),
  isDummy: integer('is_dummy').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  createdBy: integer('created_by'),
  updatedBy: integer('updated_by'),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  firebaseUid: text('firebase_uid').unique(),
  username: text('username').notNull().unique(),
  email: text('email').unique(),
  passwordHash: text('password_hash').notNull(),
  memberId: integer('member_id')
    .unique()
    .references(() => members.id, { onDelete: 'set null' }),
  primaryUnitId: integer('primary_unit_id').references(() => organizationalUnits.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('aktif'),
  failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
  lockedUntil: text('locked_until'),
  mustChangePassword: integer('must_change_password').notNull().default(0),
  avatarDataUrl: text('avatar_data_url'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const userRoles = pgTable(
  'user_roles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: integer('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    unitId: integer('unit_id').references(() => organizationalUnits.id, { onDelete: 'cascade' }),
    periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
    grantedBy: integer('granted_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  },
  (t) => [uniqueIndex('user_roles_user_role_unit_idx').on(t.userId, t.roleId, t.unitId)]
);

export const sessions = pgTable('sessions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  revokedAt: text('revoked_at'),
});

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: text('expires_at').notNull(),
  usedAt: text('used_at'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const appointments = pgTable('appointments', {
  id: serial('id').primaryKey(),
  memberId: integer('member_id')
    .notNull()
    .references(() => members.id, { onDelete: 'cascade' }),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id, { onDelete: 'cascade' }),
  periodId: integer('period_id')
    .notNull()
    .references(() => leadershipPeriods.id, { onDelete: 'cascade' }),
  positionTitle: text('position_title').notNull(),
  positionGroup: text('position_group').notNull().default('pengurus'),
  isPublicVisible: integer('is_public_visible').notNull().default(0),
  isDummy: integer('is_dummy').notNull().default(0),
  startDate: text('start_date').notNull(),
  endDate: text('end_date'),
  status: text('status').notNull().default('aktif'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
});

export const attachments = pgTable('attachments', {
  id: serial('id').primaryKey(),
  storageKey: text('storage_key').notNull().unique(),
  originalName: text('original_name').notNull(),
  mimeType: text('mime_type').notNull(),
  sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
  module: text('module').notNull(),
  unitId: integer('unit_id').references(() => organizationalUnits.id, { onDelete: 'set null' }),
  classification: text('classification').notNull().default('internal'),
  contentBase64: text('content_base64'),
  uploadedBy: integer('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const publicationPolicies = pgTable('publication_policies', {
  id: serial('id').primaryKey(),
  scopeType: text('scope_type').notNull(),
  unitId: integer('unit_id')
    .unique()
    .references(() => organizationalUnits.id, { onDelete: 'cascade' }),
  mode: text('mode').notNull().default('direct'),
  allowedApproverRoles: text('allowed_approver_roles').notNull(),
  dpcAuthority: text('dpc_authority').notNull().default('dpd_only'),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
});

export const contents = pgTable('contents', {
  id: serial('id').primaryKey(),
  contentType: text('content_type').notNull(),
  title: text('title').notNull(),
  slug: text('slug').notNull().unique(),
  summary: text('summary').notNull(),
  body: text('body').notNull(),
  category: text('category').notNull(),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
  authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  visibility: text('visibility').notNull().default('publik'),
  status: text('status').notNull().default('draft'),
  policyModeSnapshot: text('policy_mode_snapshot').notNull().default('direct'),
  eventStartAt: text('event_start_at'),
  eventEndAt: text('event_end_at'),
  eventLocation: text('event_location'),
  publishedAt: text('published_at'),
  scheduledAt: text('scheduled_at'),
  attachmentId: integer('attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
  isDummy: integer('is_dummy').notNull().default(0),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const contentRevisions = pgTable('content_revisions', {
  id: serial('id').primaryKey(),
  contentId: integer('content_id')
    .notNull()
    .references(() => contents.id, { onDelete: 'cascade' }),
  revisionNumber: integer('revision_number').notNull(),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  body: text('body').notNull(),
  editedBy: integer('edited_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const contentApprovals = pgTable('content_approvals', {
  id: serial('id').primaryKey(),
  contentId: integer('content_id')
    .notNull()
    .references(() => contents.id, { onDelete: 'cascade' }),
  action: text('action').notNull(),
  actorUserId: integer('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
  actorRoleCode: text('actor_role_code'),
  decisionNote: text('decision_note'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const elections = pgTable('elections', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description').notNull(),
  purpose: text('purpose').notNull(),
  unitId: integer('unit_id').references(() => organizationalUnits.id, { onDelete: 'set null' }),
  periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
  voterScope: text('voter_scope').notNull().default('anggota_dan_pengurus'),
  voterSelectionMode: text('voter_selection_mode').notNull().default('semua'),
  status: text('status').notNull().default('belum_dibuka'),
  opensAt: text('opens_at'),
  closesAt: text('closes_at'),
  resultsVisibility: text('results_visibility').notNull().default('voters_after_close'),
  resultsPublished: integer('results_published').notNull().default(0),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const electionOptions = pgTable('election_options', {
  id: serial('id').primaryKey(),
  electionId: integer('election_id')
    .notNull()
    .references(() => elections.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  description: text('description'),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const electionSelectedMembers = pgTable(
  'election_selected_members',
  {
    electionId: integer('election_id')
      .notNull()
      .references(() => elections.id, { onDelete: 'cascade' }),
    memberId: integer('member_id')
      .notNull()
      .references(() => members.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.electionId, t.memberId] })]
);

export const eligibleVoters = pgTable(
  'eligible_voters',
  {
    id: serial('id').primaryKey(),
    electionId: integer('election_id')
      .notNull()
      .references(() => elections.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    voterGroup: text('voter_group').notNull(),
    hasVoted: integer('has_voted').notNull().default(0),
    votedAt: text('voted_at'),
  },
  (t) => [uniqueIndex('eligible_voters_election_user_idx').on(t.electionId, t.userId)]
);

export const ballots = pgTable('ballots', {
  id: serial('id').primaryKey(),
  electionId: integer('election_id')
    .notNull()
    .references(() => elections.id, { onDelete: 'cascade' }),
  optionId: integer('option_id')
    .notNull()
    .references(() => electionOptions.id, { onDelete: 'cascade' }),
  receiptHash: text('receipt_hash').notNull().unique(),
  castAt: text('cast_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const submissions = pgTable('submissions', {
  id: serial('id').primaryKey(),
  ticketCode: text('ticket_code').notNull().unique(),
  trackingTokenHash: text('tracking_token_hash').notNull(),
  isAnonymous: integer('is_anonymous').notNull().default(1),
  submitterUserId: integer('submitter_user_id').references(() => users.id, { onDelete: 'set null' }),
  submitterContactNote: text('submitter_contact_note'),
  category: text('category').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  targetUnitId: integer('target_unit_id').references(() => organizationalUnits.id, {
    onDelete: 'set null',
  }),
  status: text('status').notNull().default('baru'),
  assignedToUserId: integer('assigned_to_user_id').references(() => users.id, {
    onDelete: 'set null',
  }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const submissionUpdates = pgTable('submission_updates', {
  id: serial('id').primaryKey(),
  submissionId: integer('submission_id')
    .notNull()
    .references(() => submissions.id, { onDelete: 'cascade' }),
  authorType: text('author_type').notNull(),
  authorUserId: integer('author_user_id').references(() => users.id, { onDelete: 'set null' }),
  statusAfter: text('status_after').notNull(),
  note: text('note').notNull(),
  isVisibleToReporter: integer('is_visible_to_reporter').notNull().default(1),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const financialCategories = pgTable('financial_categories', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  txType: text('tx_type').notNull(),
  isPlaceholder: integer('is_placeholder').notNull().default(0),
  isActive: integer('is_active').notNull().default(1),
});

export const fundingSources = pgTable('funding_sources', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  description: text('description'),
  isPlaceholder: integer('is_placeholder').notNull().default(0),
  isActive: integer('is_active').notNull().default(1),
});

export const financialTransactions = pgTable('financial_transactions', {
  id: serial('id').primaryKey(),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
  txType: text('tx_type').notNull(),
  categoryId: integer('category_id')
    .notNull()
    .references(() => financialCategories.id),
  fundingSourceId: integer('funding_source_id')
    .notNull()
    .references(() => fundingSources.id),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  txDate: text('tx_date').notNull(),
  description: text('description').notNull(),
  receiptAttachmentId: integer('receipt_attachment_id').references(() => attachments.id, {
    onDelete: 'set null',
  }),
  approvalStatus: text('approval_status').notNull().default('tercatat'),
  approvedBy: integer('approved_by').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: text('approved_at'),
  isDummy: integer('is_dummy').notNull().default(0),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const correspondence = pgTable('correspondence', {
  id: serial('id').primaryKey(),
  direction: text('direction').notNull(),
  letterNumber: text('letter_number').notNull(),
  numberPatternUsed: text('number_pattern_used'),
  letterDate: text('letter_date').notNull(),
  subject: text('subject').notNull(),
  counterparty: text('counterparty').notNull(),
  body: text('body'),
  recipientMode: text('recipient_mode').notNull().default('arsip'),
  recipientSummary: text('recipient_summary'),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
  classification: text('classification').notNull().default('biasa'),
  followUpStatus: text('follow_up_status').notNull().default('perlu_tindak_lanjut'),
  attachmentId: integer('attachment_id').references(() => attachments.id, { onDelete: 'set null' }),
  notes: text('notes'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const correspondenceRecipients = pgTable('correspondence_recipients', {
  id: serial('id').primaryKey(),
  correspondenceId: integer('correspondence_id')
    .notNull()
    .references(() => correspondence.id, { onDelete: 'cascade' }),
  recipientKind: text('recipient_kind').notNull(),
  unitId: integer('unit_id').references(() => organizationalUnits.id, { onDelete: 'cascade' }),
  memberId: integer('member_id').references(() => members.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const correspondenceReads = pgTable(
  'correspondence_reads',
  {
    correspondenceId: integer('correspondence_id')
      .notNull()
      .references(() => correspondence.id, { onDelete: 'cascade' }),
    userId: integer('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    readAt: text('read_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  },
  (t) => [primaryKey({ columns: [t.correspondenceId, t.userId] })]
);

export const meetings = pgTable('meetings', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  periodId: integer('period_id').references(() => leadershipPeriods.id, { onDelete: 'set null' }),
  meetingType: text('meeting_type').notNull().default('internal'),
  scheduledAt: text('scheduled_at').notNull(),
  locationOrLink: text('location_or_link').notNull(),
  agenda: text('agenda').notNull(),
  minutesSummary: text('minutes_summary'),
  status: text('status').notNull().default('dijadwalkan'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const meetingAttendees = pgTable(
  'meeting_attendees',
  {
    id: serial('id').primaryKey(),
    meetingId: integer('meeting_id')
      .notNull()
      .references(() => meetings.id, { onDelete: 'cascade' }),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    memberId: integer('member_id').references(() => members.id, { onDelete: 'cascade' }),
    attendanceStatus: text('attendance_status').notNull().default('diundang'),
  },
  (t) => [uniqueIndex('meeting_attendees_meeting_member_idx').on(t.meetingId, t.memberId)]
);

export const actionItems = pgTable('action_items', {
  id: serial('id').primaryKey(),
  meetingId: integer('meeting_id').references(() => meetings.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  assignedUserId: integer('assigned_user_id').references(() => users.id, { onDelete: 'set null' }),
  unitId: integer('unit_id')
    .notNull()
    .references(() => organizationalUnits.id),
  dueDate: text('due_date'),
  status: text('status').notNull().default('terbuka'),
  createdBy: integer('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  category: text('category').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  linkTab: text('link_tab'),
  isRead: integer('is_read').notNull().default(0),
  readAt: text('read_at'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const notificationPreferences = pgTable('notification_preferences', {
  userId: integer('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  inAppEnabled: integer('in_app_enabled').notNull().default(1),
  emailAdapterEnabled: integer('email_adapter_enabled').notNull().default(0),
  smsAdapterEnabled: integer('sms_adapter_enabled').notNull().default(0),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const systemConfigs = pgTable('system_configs', {
  key: text('key').primaryKey(),
  valueJson: text('value_json').notNull(),
  description: text('description').notNull(),
  updatedBy: integer('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: text('updated_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorUserId: integer('actor_user_id'),
  actorLabel: text('actor_label').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  unitId: integer('unit_id'),
  outcome: text('outcome').notNull(),
  summary: text('summary').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: text('created_at').notNull().default(sql`to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS')`),
});
