import type Database from 'better-sqlite3';

interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_relational_schema',
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS organizational_units (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          unit_type TEXT NOT NULL CHECK (unit_type IN ('DPD', 'DPC')),
          parent_unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'nonaktif', 'placeholder')),
          is_public_visible INTEGER NOT NULL DEFAULT 1,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          address_placeholder TEXT,
          contact_placeholder TEXT,
          description TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS leadership_periods (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'aktif', 'selesai')),
          notes TEXT,
          is_placeholder INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          created_by INTEGER
        );

        CREATE TABLE IF NOT EXISTS roles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT,
          is_system INTEGER NOT NULL DEFAULT 1,
          is_approver_official INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS permissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          module TEXT NOT NULL,
          action TEXT NOT NULL,
          description TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS role_permissions (
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
          permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
          PRIMARY KEY (role_id, permission_id)
        );

        CREATE TABLE IF NOT EXISTS members (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          internal_code TEXT NOT NULL UNIQUE,
          official_number_placeholder TEXT,
          full_name TEXT NOT NULL,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          membership_status TEXT NOT NULL DEFAULT 'aktif' CHECK (membership_status IN ('calon', 'aktif', 'nonaktif', 'demisioner')),
          join_date TEXT,
          email_private TEXT,
          phone_private TEXT,
          address_private TEXT,
          is_public_profile INTEGER NOT NULL DEFAULT 0,
          public_display_name TEXT,
          public_bio TEXT,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          created_by INTEGER,
          updated_by INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_members_unit ON members(unit_id);

        CREATE TABLE IF NOT EXISTS users (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE,
          email TEXT UNIQUE,
          password_hash TEXT NOT NULL,
          member_id INTEGER UNIQUE REFERENCES members(id) ON DELETE SET NULL,
          primary_unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('diundang', 'aktif', 'nonaktif')),
          failed_login_attempts INTEGER NOT NULL DEFAULT 0,
          locked_until TEXT,
          must_change_password INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS user_roles (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
          unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE,
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (user_id, role_id, unit_id)
        );
        CREATE INDEX IF NOT EXISTS idx_user_roles_user ON user_roles(user_id);

        CREATE TABLE IF NOT EXISTS sessions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          ip_address TEXT,
          user_agent TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          revoked_at TEXT
        );

        CREATE TABLE IF NOT EXISTS password_reset_tokens (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          token_hash TEXT NOT NULL UNIQUE,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS appointments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id) ON DELETE CASCADE,
          period_id INTEGER NOT NULL REFERENCES leadership_periods(id) ON DELETE CASCADE,
          position_title TEXT NOT NULL,
          position_group TEXT NOT NULL DEFAULT 'pengurus' CHECK (position_group IN ('ketua', 'wakil_ketua', 'sekretaris', 'bendahara', 'pengurus', 'pimpinan', 'sekretariat', 'koorbid_roadmap')),
          is_public_visible INTEGER NOT NULL DEFAULT 0,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          start_date TEXT NOT NULL,
          end_date TEXT,
          status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'selesai')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        );
        CREATE INDEX IF NOT EXISTS idx_appointments_period_unit ON appointments(period_id, unit_id);

        CREATE TABLE IF NOT EXISTS attachments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          storage_key TEXT NOT NULL UNIQUE,
          original_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          module TEXT NOT NULL,
          unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
          classification TEXT NOT NULL DEFAULT 'internal' CHECK (classification IN ('publik', 'internal', 'terbatas', 'rahasia')),
          uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS publication_policies (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          scope_type TEXT NOT NULL CHECK (scope_type IN ('DPD', 'DPC_DEFAULT', 'DPC_UNIT')),
          unit_id INTEGER UNIQUE REFERENCES organizational_units(id) ON DELETE CASCADE,
          mode TEXT NOT NULL DEFAULT 'direct' CHECK (mode IN ('direct', 'approval')),
          allowed_approver_roles TEXT NOT NULL DEFAULT '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]',
          dpc_authority TEXT NOT NULL DEFAULT 'dpd_only' CHECK (dpc_authority IN ('dpd_only', 'dpd_or_dpc_designated')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS contents (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_type TEXT NOT NULL CHECK (content_type IN ('berita', 'publikasi', 'kegiatan')),
          title TEXT NOT NULL,
          slug TEXT NOT NULL UNIQUE,
          summary TEXT NOT NULL,
          body TEXT NOT NULL,
          category TEXT NOT NULL,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          visibility TEXT NOT NULL DEFAULT 'publik' CHECK (visibility IN ('publik', 'internal')),
          status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'diajukan', 'menunggu_persetujuan', 'disetujui', 'terjadwal', 'terbit', 'ditolak', 'diarsipkan')),
          policy_mode_snapshot TEXT NOT NULL DEFAULT 'direct' CHECK (policy_mode_snapshot IN ('direct', 'approval')),
          event_start_at TEXT,
          event_end_at TEXT,
          event_location TEXT,
          published_at TEXT,
          scheduled_at TEXT,
          attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_contents_status_vis ON contents(status, visibility);

        CREATE TABLE IF NOT EXISTS content_revisions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
          revision_number INTEGER NOT NULL,
          title TEXT NOT NULL,
          summary TEXT NOT NULL,
          body TEXT NOT NULL,
          edited_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS content_approvals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          content_id INTEGER NOT NULL REFERENCES contents(id) ON DELETE CASCADE,
          action TEXT NOT NULL CHECK (action IN ('ajukan', 'setujui', 'tolak', 'tarik', 'terbitkan')),
          actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          actor_role_code TEXT,
          decision_note TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS elections (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          purpose TEXT NOT NULL,
          unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          voter_scope TEXT NOT NULL DEFAULT 'anggota_dan_pengurus' CHECK (voter_scope IN ('anggota', 'pengurus', 'anggota_dan_pengurus')),
          status TEXT NOT NULL DEFAULT 'belum_dibuka' CHECK (status IN ('belum_dibuka', 'aktif', 'ditutup', 'dibatalkan')),
          opens_at TEXT,
          closes_at TEXT,
          results_visibility TEXT NOT NULL DEFAULT 'voters_after_close' CHECK (results_visibility IN ('panitia_only', 'voters_after_close', 'internal_all_after_close')),
          results_published INTEGER NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS election_options (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
          label TEXT NOT NULL,
          description TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS eligible_voters (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          voter_group TEXT NOT NULL CHECK (voter_group IN ('anggota', 'pengurus')),
          has_voted INTEGER NOT NULL DEFAULT 0,
          voted_at TEXT,
          UNIQUE (election_id, user_id)
        );

        CREATE TABLE IF NOT EXISTS ballots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
          option_id INTEGER NOT NULL REFERENCES election_options(id) ON DELETE CASCADE,
          receipt_hash TEXT NOT NULL UNIQUE,
          cast_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS submissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          ticket_code TEXT NOT NULL UNIQUE,
          tracking_token_hash TEXT NOT NULL,
          is_anonymous INTEGER NOT NULL DEFAULT 1,
          submitter_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          submitter_contact_note TEXT,
          category TEXT NOT NULL CHECK (category IN ('aspirasi', 'pengaduan', 'saran_organisasi')),
          subject TEXT NOT NULL,
          message TEXT NOT NULL,
          target_unit_id INTEGER REFERENCES organizational_units(id) ON DELETE SET NULL,
          status TEXT NOT NULL DEFAULT 'baru' CHECK (status IN ('baru', 'ditinjau', 'diproses', 'menunggu_informasi', 'selesai', 'ditutup')),
          assigned_to_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS submission_updates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          submission_id INTEGER NOT NULL REFERENCES submissions(id) ON DELETE CASCADE,
          author_type TEXT NOT NULL CHECK (author_type IN ('petugas', 'pelapor')),
          author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          status_after TEXT NOT NULL,
          note TEXT NOT NULL,
          is_visible_to_reporter INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS financial_categories (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          tx_type TEXT NOT NULL CHECK (tx_type IN ('pemasukan', 'pengeluaran')),
          is_placeholder INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS funding_sources (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          code TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT,
          is_placeholder INTEGER NOT NULL DEFAULT 1,
          is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS financial_transactions (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          tx_type TEXT NOT NULL CHECK (tx_type IN ('pemasukan', 'pengeluaran')),
          category_id INTEGER NOT NULL REFERENCES financial_categories(id),
          funding_source_id INTEGER NOT NULL REFERENCES funding_sources(id),
          amount INTEGER NOT NULL CHECK (amount > 0),
          tx_date TEXT NOT NULL,
          description TEXT NOT NULL,
          receipt_attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
          approval_status TEXT NOT NULL DEFAULT 'tercatat' CHECK (approval_status IN ('tercatat', 'disetujui_publik')),
          approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          approved_at TEXT,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_finance_unit_date ON financial_transactions(unit_id, tx_date);

        CREATE TABLE IF NOT EXISTS correspondence (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          direction TEXT NOT NULL CHECK (direction IN ('masuk', 'keluar')),
          letter_number TEXT NOT NULL,
          number_pattern_used TEXT,
          letter_date TEXT NOT NULL,
          subject TEXT NOT NULL,
          counterparty TEXT NOT NULL,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          classification TEXT NOT NULL DEFAULT 'biasa' CHECK (classification IN ('biasa', 'terbatas', 'rahasia')),
          follow_up_status TEXT NOT NULL DEFAULT 'perlu_tindak_lanjut' CHECK (follow_up_status IN ('perlu_tindak_lanjut', 'diproses', 'selesai', 'diarsipkan')),
          attachment_id INTEGER REFERENCES attachments(id) ON DELETE SET NULL,
          notes TEXT,
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS meetings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          title TEXT NOT NULL,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          period_id INTEGER REFERENCES leadership_periods(id) ON DELETE SET NULL,
          meeting_type TEXT NOT NULL DEFAULT 'internal' CHECK (meeting_type IN ('internal', 'terbuka')),
          scheduled_at TEXT NOT NULL,
          location_or_link TEXT NOT NULL,
          agenda TEXT NOT NULL,
          minutes_summary TEXT,
          status TEXT NOT NULL DEFAULT 'dijadwalkan' CHECK (status IN ('dijadwalkan', 'berlangsung', 'selesai', 'dibatalkan')),
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS meeting_attendees (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
          attendance_status TEXT NOT NULL DEFAULT 'diundang' CHECK (attendance_status IN ('diundang', 'hadir', 'izin', 'tidak_hadir')),
          UNIQUE (meeting_id, member_id)
        );

        CREATE TABLE IF NOT EXISTS action_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          meeting_id INTEGER REFERENCES meetings(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          assigned_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id),
          due_date TEXT,
          status TEXT NOT NULL DEFAULT 'terbuka' CHECK (status IN ('terbuka', 'dikerjakan', 'selesai')),
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          body TEXT NOT NULL,
          link_tab TEXT,
          is_read INTEGER NOT NULL DEFAULT 0,
          read_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);

        CREATE TABLE IF NOT EXISTS notification_preferences (
          user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          in_app_enabled INTEGER NOT NULL DEFAULT 1,
          email_adapter_enabled INTEGER NOT NULL DEFAULT 0,
          sms_adapter_enabled INTEGER NOT NULL DEFAULT 0,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS system_configs (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          description TEXT NOT NULL,
          updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          actor_user_id INTEGER,
          actor_label TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          unit_id INTEGER,
          outcome TEXT NOT NULL CHECK (outcome IN ('berhasil', 'ditolak', 'gagal')),
          summary TEXT NOT NULL,
          metadata_json TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
      `);
    },
  },
  {
    version: 2,
    name: 'seed_rbac_and_placeholders',
    up: (db) => {
      const permissionsData: Array<[string, string, string, string]> = [
        ['dashboard:view', 'dashboard', 'view', 'Mengakses dashboard internal'],
        ['members:view', 'members', 'view', 'Melihat daftar anggota dalam lingkup izin'],
        ['members:create', 'members', 'create', 'Menambah profil anggota baru'],
        ['members:update', 'members', 'update', 'Mengubah profil anggota dan flag publikasi'],
        ['members:archive', 'members', 'archive', 'Menonaktifkan atau mengarsipkan anggota'],
        ['accounts:manage', 'accounts', 'manage', 'Mengundang, mengaktifkan, menonaktifkan akun & reset akses'],
        ['rbac:manage', 'rbac', 'manage', 'Mengelola peran, hak akses, dan penugasan peran pengguna'],
        ['units:view', 'units', 'view', 'Melihat profil unit DPD dan DPC'],
        ['units:manage', 'units', 'manage', 'Mengelola unit DPC dan penempatan pengurus'],
        ['periods:manage', 'periods', 'manage', 'Mengelola periode kepengurusan dan riwayat jabatan'],
        ['content:view', 'content', 'view', 'Melihat daftar berita, publikasi, dan kegiatan internal/publik'],
        ['content:create', 'content', 'create', 'Membuat dan mengajukan berita, publikasi, dan kegiatan'],
        ['content:update', 'content', 'update', 'Menyunting berita, publikasi, dan kegiatan'],
        ['content:approve', 'content', 'approve', 'Menyetujui atau menolak pengajuan publikasi konten'],
        ['content:archive', 'content', 'archive', 'Menarik atau mengarsipkan konten'],
        ['policy:manage', 'policy', 'manage', 'Mengubah kebijakan publikasi DPD dan kebijakan konten DPC'],
        ['elections:view', 'elections', 'view', 'Melihat daftar pemilihan internal'],
        ['elections:manage', 'elections', 'manage', 'Membuat, membuka, menutup, dan mengatur pemilihan e-voting'],
        ['elections:vote', 'elections', 'vote', 'Memberikan suara pada pemilihan yang memenuhi syarat'],
        ['elections:results', 'elections', 'results', 'Melihat rekap hasil e-voting sesuai kebijakan pemilihan'],
        ['submissions:create', 'submissions', 'create', 'Mengirim aspirasi/pengaduan dari dalam akun'],
        ['submissions:view_assigned', 'submissions', 'view_assigned', 'Melihat aspirasi/pengaduan yang ditugaskan'],
        ['submissions:manage', 'submissions', 'manage', 'Mengelola penugasan dan tindak lanjut aspirasi/pengaduan'],
        ['finance:view', 'finance', 'view', 'Melihat transaksi dan saldo keuangan sesuai unit'],
        ['finance:create', 'finance', 'create', 'Mencatat pemasukan/pengeluaran dan mengunggah bukti'],
        ['finance:approve_public', 'finance', 'approve_public', 'Menyetujui ringkasan keuangan untuk laporan publik'],
        ['finance:export', 'finance', 'export', 'Mengunduh laporan keuangan format PDF dan Excel'],
        ['correspondence:view', 'correspondence', 'view', 'Melihat surat-menyurat dan arsip sesuai klasifikasi'],
        ['correspondence:manage', 'correspondence', 'manage', 'Mencatat surat masuk/keluar dan mengunggah dokumen arsip'],
        ['meetings:view', 'meetings', 'view', 'Melihat agenda rapat, notulen, dan tindak lanjut'],
        ['meetings:manage', 'meetings', 'manage', 'Membuat agenda rapat, mencatat notulen, dan menugaskan tindak lanjut'],
        ['audit:view', 'audit', 'view', 'Melihat log audit sistem dan perubahan kebijakan'],
        ['config:manage', 'config', 'manage', 'Mengelola konfigurasi pola nomor, retensi, dan placeholder organisasi'],
      ];

      const insertPerm = db.prepare(
        `INSERT OR IGNORE INTO permissions (code, module, action, description) VALUES (?, ?, ?, ?)`
      );
      for (const p of permissionsData) {
        insertPerm.run(...p);
      }

      const rolesData: Array<[string, string, string, number, number]> = [
        ['superadmin', 'Superadmin / Pengelola Sistem', 'Konfigurasi teknis, manajemen akun, RBAC, dan audit sistem.', 1, 0],
        ['ketua_dpd', 'Ketua DPD (Placeholder Jabatan)', 'Pimpinan DPD yang berwenang menyetujui publikasi, keuangan publik, dan kebijakan.', 1, 1],
        ['wakil_ketua_dpd', 'Wakil Ketua DPD (Placeholder Jabatan)', 'Pimpinan DPD yang dapat dipilih dalam kebijakan persetujuan publikasi.', 1, 1],
        ['sekretaris_dpd', 'Sekretaris DPD (Placeholder Jabatan)', 'Pejabat sekretariat DPD yang dapat dipilih dalam kebijakan persetujuan publikasi dan surat.', 1, 1],
        ['pengurus_dpd', 'Pengurus DPD', 'Pengurus tingkat DPD dengan akses operasional lintas unit sesuai izin.', 1, 0],
        ['pengurus_dpc', 'Pengurus DPC', 'Pengurus tingkat DPC dengan isolasi data terbatas pada DPC yang ditugaskan.', 1, 0],
        ['anggota', 'Anggota', 'Anggota terdaftar dengan akses fitur anggota, voting yang berhak, dan aspirasi.', 1, 0],
        ['petugas_aspirasi', 'Petugas Penanganan Aspirasi', 'Petugas khusus yang ditugaskan meninjau dan menindaklanjuti aspirasi/pengaduan.', 1, 0],
      ];

      const insertRole = db.prepare(
        `INSERT OR IGNORE INTO roles (code, name, description, is_system, is_approver_official) VALUES (?, ?, ?, ?, ?)`
      );
      for (const r of rolesData) {
        insertRole.run(...r);
      }

      const grantMap: Record<string, string[]> = {
        superadmin: [
          'dashboard:view', 'accounts:manage', 'rbac:manage', 'units:view', 'units:manage',
          'periods:manage', 'policy:manage', 'audit:view', 'config:manage',
          'members:view', 'members:create', 'members:update', 'members:archive',
          'content:view', 'content:create', 'content:update', 'content:archive',
          'elections:view', 'elections:manage', 'elections:results',
          'finance:view', 'finance:create', 'finance:export',
          'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
        ],
        ketua_dpd: [
          'dashboard:view', 'members:view', 'units:view', 'units:manage', 'periods:manage',
          'content:view', 'content:create', 'content:update', 'content:approve', 'content:archive',
          'policy:manage', 'elections:view', 'elections:manage', 'elections:vote', 'elections:results',
          'finance:view', 'finance:approve_public', 'finance:export',
          'correspondence:view', 'correspondence:manage', 'meetings:view', 'meetings:manage', 'audit:view',
        ],
        wakil_ketua_dpd: [
          'dashboard:view', 'members:view', 'units:view', 'content:view', 'content:create',
          'content:update', 'content:approve', 'elections:view', 'elections:vote', 'elections:results',
          'finance:view', 'finance:export', 'correspondence:view', 'meetings:view', 'meetings:manage',
        ],
        sekretaris_dpd: [
          'dashboard:view', 'members:view', 'members:create', 'members:update', 'units:view',
          'periods:manage', 'content:view', 'content:create', 'content:update', 'content:approve',
          'policy:manage', 'elections:view', 'elections:manage', 'elections:vote', 'elections:results',
          'finance:view', 'finance:export', 'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
        ],
        pengurus_dpd: [
          'dashboard:view', 'members:view', 'members:create', 'members:update', 'units:view',
          'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
          'finance:view', 'finance:create', 'finance:export', 'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
        ],
        pengurus_dpc: [
          'dashboard:view', 'members:view', 'members:create', 'members:update', 'units:view',
          'content:view', 'content:create', 'content:update', 'elections:view', 'elections:vote',
          'finance:view', 'finance:create', 'finance:export', 'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
        ],
        anggota: [
          'dashboard:view', 'units:view', 'content:view', 'elections:view', 'elections:vote',
          'submissions:create', 'meetings:view',
        ],
        petugas_aspirasi: [
          'dashboard:view', 'submissions:view_assigned', 'submissions:manage',
        ],
      };

      const findRole = db.prepare(`SELECT id FROM roles WHERE code = ?`);
      const findPerm = db.prepare(`SELECT id FROM permissions WHERE code = ?`);
      const insertRP = db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`);

      for (const [roleCode, permCodes] of Object.entries(grantMap)) {
        const role = findRole.get(roleCode) as { id: number } | undefined;
        if (!role) continue;
        for (const pCode of permCodes) {
          const perm = findPerm.get(pCode) as { id: number } | undefined;
          if (perm) {
            insertRP.run(role.id, perm.id);
          }
        }
      }

      // Seed DPD 9 JEMBER + 2 placeholder DPCs
      db.prepare(`
        INSERT OR IGNORE INTO organizational_units
        (id, code, name, unit_type, parent_unit_id, status, is_public_visible, is_dummy, address_placeholder, contact_placeholder, description)
        VALUES
        (1, 'DPD-9-JEMBER', 'DPD 9 JEMBER', 'DPD', NULL, 'aktif', 1, 0, '[Placeholder Alamat Sekretariat DPD 9 JEMBER — Belum Ditetapkan]', '[Placeholder Kontak Resmi DPD — Belum Ditetapkan]', 'Dewan Pengurus Daerah 9 Jember. Data alamat, logo, dan kontak resmi menunggu ketetapan organisasi.'),
        (2, 'DPC-CONTOH-A', 'DPC Wilayah Contoh A (Placeholder)', 'DPC', 1, 'placeholder', 1, 1, '[Placeholder Alamat DPC A]', '[Placeholder Kontak DPC A]', 'Unit DPC contoh untuk demonstrasi tata kelola dan isolasi data tingkat cabang. Ganti dengan daftar DPC resmi setelah ditetapkan.'),
        (3, 'DPC-CONTOH-B', 'DPC Wilayah Contoh B (Placeholder)', 'DPC', 1, 'placeholder', 1, 1, '[Placeholder Alamat DPC B]', '[Placeholder Kontak DPC B]', 'Unit DPC contoh kedua untuk verifikasi pembatasan akses lintas DPC.')
      `).run();

      // Seed active placeholder period
      db.prepare(`
        INSERT OR IGNORE INTO leadership_periods
        (id, name, start_date, end_date, status, notes, is_placeholder)
        VALUES
        (1, 'Periode Kepengurusan (Placeholder Awal)', '2026-01-01', '2029-12-31', 'aktif', 'Placeholder awal sambil menunggu SK resmi rentang periode kepengurusan DPD 9 JEMBER.', 1)
      `).run();

      // Seed default publication policies
      db.prepare(`
        INSERT OR IGNORE INTO publication_policies (id, scope_type, unit_id, mode, allowed_approver_roles, dpc_authority)
        VALUES
        (1, 'DPD', 1, 'direct', '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]', 'dpd_only'),
        (2, 'DPC_DEFAULT', NULL, 'direct', '["ketua_dpd","wakil_ketua_dpd","sekretaris_dpd"]', 'dpd_only')
      `).run();

      // Seed initial financial categories & funding sources
      db.prepare(`
        INSERT OR IGNORE INTO financial_categories (code, name, tx_type, is_placeholder) VALUES
        ('KAT-MASUK-IURAN', 'Iuran / Kontribusi Internal', 'pemasukan', 0),
        ('KAT-MASUK-HIBAH', 'Dukungan Kegiatan / Donasi Sah', 'pemasukan', 0),
        ('KAT-KELUAR-OPR', 'Operasional Sekretariat', 'pengeluaran', 0),
        ('KAT-KELUAR-KEG', 'Penyelenggaraan Kegiatan & Rapat', 'pengeluaran', 0)
      `).run();

      db.prepare(`
        INSERT OR IGNORE INTO funding_sources (code, name, description, is_placeholder) VALUES
        ('SUMBER-KAS-UMUM', 'Kas Operasional Organisasi', 'Akun kas operasional organisasi DPD 9 JEMBER.', 0),
        ('SUMBER-SWADAYA', 'Partisipasi Anggota / Swadaya', 'Sumber dana partisipatif untuk kegiatan internal/publik.', 0)
      `).run();

      // Seed system configs (placeholders)
      const upsertCfg = db.prepare(
        `INSERT OR IGNORE INTO system_configs (key, value_json, description) VALUES (?, ?, ?)`
      );
      upsertCfg.run(
        'organization_profile',
        JSON.stringify({
          officialName: 'DPD 9 JEMBER',
          addressPlaceholder: '[Alamat Sekretariat Resmi Belum Ditetapkan]',
          contactPlaceholder: '[Email & Telepon Resmi Belum Ditetapkan]',
          bankAccountPlaceholder: '[Nomor Rekening Resmi Belum Ditetapkan — Jangan tampilkan ke publik sebelum disahkan]',
          logoStatus: 'Belum ditetapkan secara resmi',
        }),
        'Profil organisasi dan placeholder informasi resmi DPD 9 JEMBER'
      );
      upsertCfg.run(
        'letter_number_pattern',
        JSON.stringify({
          incomingPattern: '{NO}/SM/{UNIT}/{BLN_ROMAWI}/{THN}',
          outgoingPattern: '{NO}/SK/{UNIT}/{BLN_ROMAWI}/{THN}',
          note: 'Pola sementara yang dapat disesuaikan setelah tata naskah dinas resmi disahkan.',
        }),
        'Pola penomoran surat masuk dan keluar yang dapat dikonfigurasi'
      );
      upsertCfg.run(
        'privacy_retention_policy',
        JSON.stringify({
          anonymousTicketRetentionDays: 365,
          auditLogRetentionDays: 1825,
          publicMemberDefault: 'Semua data pribadi anggota non-publik secara default; hanya field publik eksplisit yang tampil.',
          anonymityBoundaryNote: 'Mode anonim tidak meminta atau menyimpan identitas/user_id pelapor pada tiket maupun log audit. Keterbatasan teknis: metadata jaringan level infrastruktur hosting tetap tunduk pada kebijakan server penyedia.',
          status: 'Placeholder — Menunggu pengesahan pengurus DPD',
        }),
        'Kebijakan privasi, batas anonimitas, dan retensi data'
      );
      upsertCfg.run(
        'finance_opening_balances',
        JSON.stringify({
          defaultOpeningBalance: 0,
          note: 'Saldo awal per unit menunggu verifikasi bendahara resmi.',
        }),
        'Konfigurasi saldo awal laporan keuangan'
      );
      upsertCfg.run(
        'roadmap_status',
        JSON.stringify({
          externalNotificationAdapters: {
            title: 'Kanal Email / SMS / Push Eksternal',
            status: 'BELUM AKTIF (Adapter Placeholder)',
            note: 'Menunggu kredensial provider resmi dari organisasi.',
          },
        }),
        'Daftar fitur roadmap dan keputusan organisasi yang belum ditetapkan'
      );

      // Seed clearly labeled dummy demonstration content (marked is_dummy=1)
      db.prepare(`
        INSERT OR IGNORE INTO contents
        (id, content_type, title, slug, summary, body, category, unit_id, period_id, visibility, status, policy_mode_snapshot, published_at, is_dummy)
        VALUES
        (1, 'publikasi', 'Informasi Kesiapan Portal Publik & Tata Kelola SISPKA DPD 9 JEMBER', 'kesiapan-portal-publik-sispka-dpd-9-jember',
         'Ringkasan struktur portal informasi, alur publikasi terkontrol, dan kanal aspirasi bagi anggota serta masyarakat.',
         'Portal SISPKA DPD 9 JEMBER disiapkan sebagai ruang informasi terstruktur untuk publikasi kegiatan, struktur organisasi, laporan keuangan publik yang telah disetujui, serta kanal aspirasi.\n\nSeluruh data resmi pejabat, nomor keanggotaan, alamat sekretariat, dan rekening resmi masih menggunakan penanda placeholder sambil menunggu ketetapan organisasi.',
         'Tata Kelola', 1, 1, 'publik', 'terbit', 'direct', datetime('now'), 1),
        (2, 'kegiatan', 'Agenda Konsolidasi Tata Kelola Administrasi (Contoh Demonstrasi)', 'agenda-konsolidasi-contoh-demonstrasi',
         'Contoh entri kegiatan publik untuk menguji tampilan jadwal, detail acara, dan pemisahan agenda internal.',
         'Entri ini merupakan contoh demonstrasi lokal untuk memverifikasi penyajian agenda kegiatan publik pada portal SISPKA DPD 9 JEMBER. Data waktu dan tempat bersifat ilustratif dan dapat diarsipkan oleh pengurus setelah agenda resmi diterbitkan.',
         'Kegiatan Publik', 1, 1, 'publik', 'terbit', 'direct', datetime('now'), 1)
      `).run();

      db.prepare(`
        UPDATE contents SET event_start_at = '2026-12-20T09:00:00', event_end_at = '2026-12-20T12:00:00', event_location = '[Placeholder Lokasi Kegiatan — Belum Ditetapkan]' WHERE id = 2
      `).run();

      // Seed 1 clearly labeled dummy approved financial summary entry so public report works & clearly marks dummy
      db.prepare(`
        INSERT OR IGNORE INTO financial_transactions
        (id, unit_id, period_id, tx_type, category_id, funding_source_id, amount, tx_date, description, approval_status, approved_at, is_dummy)
        VALUES
        (1, 1, 1, 'pemasukan', 1, 1, 1000000, '2026-12-01', '[Contoh Demonstrasi] Simulasi pencatatan kas awal untuk verifikasi laporan ringkas publik', 'disetujui_publik', datetime('now'), 1),
        (2, 1, 1, 'pengeluaran', 3, 1, 250000, '2026-12-03', '[Contoh Demonstrasi] Simulasi pengeluaran administrasi untuk verifikasi saldo berjalan', 'disetujui_publik', datetime('now'), 1)
      `).run();
    },
  },
  {
    version: 3,
    name: 'unique_member_official_number',
    up: (db) => {
      const rows = db
        .prepare(
          `SELECT id, official_number_placeholder
           FROM members
           WHERE official_number_placeholder IS NOT NULL AND TRIM(official_number_placeholder) != ''
           ORDER BY id ASC`
        )
        .all() as Array<{ id: number; official_number_placeholder: string }>;

      const seen = new Set<string>();
      const updateStmt = db.prepare(`UPDATE members SET official_number_placeholder = ? WHERE id = ?`);
      for (const row of rows) {
        const trimmed = row.official_number_placeholder.trim().replace(/\s+/g, ' ');
        const key = trimmed.toUpperCase();
        if (seen.has(key)) {
          const deduped = `${trimmed}-DUP-${row.id}`;
          updateStmt.run(deduped, row.id);
          seen.add(deduped.toUpperCase());
        } else {
          if (trimmed !== row.official_number_placeholder) {
            updateStmt.run(trimmed, row.id);
          }
          seen.add(key);
        }
      }

      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_members_official_number_unique
        ON members(UPPER(TRIM(official_number_placeholder)))
        WHERE official_number_placeholder IS NOT NULL AND TRIM(official_number_placeholder) != '';
      `);
    },
  },
  {
    version: 4,
    name: 'v4_selective_voting_inbox_clean_finance',
    up: (db) => {
      // 1. Strip "(Placeholder)" from financial categories and funding sources
      db.exec(`
        UPDATE financial_categories
        SET name = TRIM(REPLACE(name, '(Placeholder)', '')),
            is_placeholder = 0
        WHERE name LIKE '%(Placeholder)%' OR is_placeholder = 1;

        UPDATE funding_sources
        SET name = TRIM(REPLACE(name, '(Placeholder)', '')),
            is_placeholder = 0
        WHERE name LIKE '%(Placeholder)%' OR is_placeholder = 1;
      `);

      // 2. Selective registered members for e-voting
      const electionCols = (db.prepare(`PRAGMA table_info(elections)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!electionCols.includes('voter_selection_mode')) {
        db.exec(`ALTER TABLE elections ADD COLUMN voter_selection_mode TEXT NOT NULL DEFAULT 'semua';`);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS election_selected_members (
          election_id INTEGER NOT NULL REFERENCES elections(id) ON DELETE CASCADE,
          member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          PRIMARY KEY (election_id, member_id)
        );
        CREATE INDEX IF NOT EXISTS idx_election_selected_members_member ON election_selected_members(member_id);
      `);

      // 3. Full letter composition (Isi Surat) + targeted recipient delivery & read tracking
      const letterCols = (db.prepare(`PRAGMA table_info(correspondence)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!letterCols.includes('body')) {
        db.exec(`ALTER TABLE correspondence ADD COLUMN body TEXT;`);
      }
      if (!letterCols.includes('recipient_mode')) {
        db.exec(`ALTER TABLE correspondence ADD COLUMN recipient_mode TEXT NOT NULL DEFAULT 'eksternal';`);
      }
      if (!letterCols.includes('recipient_summary')) {
        db.exec(`ALTER TABLE correspondence ADD COLUMN recipient_summary TEXT;`);
      }

      db.exec(`
        CREATE TABLE IF NOT EXISTS correspondence_recipients (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          correspondence_id INTEGER NOT NULL REFERENCES correspondence(id) ON DELETE CASCADE,
          recipient_kind TEXT NOT NULL CHECK (recipient_kind IN ('dpc', 'pengurus', 'anggota')),
          unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE,
          member_id INTEGER REFERENCES members(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_corr_rec_corr ON correspondence_recipients(correspondence_id);
        CREATE INDEX IF NOT EXISTS idx_corr_rec_user ON correspondence_recipients(user_id);
        CREATE INDEX IF NOT EXISTS idx_corr_rec_unit ON correspondence_recipients(unit_id);
        CREATE INDEX IF NOT EXISTS idx_corr_rec_member ON correspondence_recipients(member_id);

        CREATE TABLE IF NOT EXISTS correspondence_reads (
          correspondence_id INTEGER NOT NULL REFERENCES correspondence(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          read_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (correspondence_id, user_id)
        );
      `);
    },
  },
  {
    version: 5,
    name: 'v5_clean_roles_and_aspiration_routing',
    up: (db) => {
      // 1. Remove "(Placeholder Jabatan)" suffix from role names
      db.exec(`
        UPDATE roles
        SET name = TRIM(REPLACE(name, '(Placeholder Jabatan)', ''))
        WHERE name LIKE '%(Placeholder Jabatan)%';
      `);

      // 2. Ensure DPC leadership roles exist cleanly
      const insertRole = db.prepare(
        `INSERT OR IGNORE INTO roles (code, name, description, is_system, is_approver_official) VALUES (?, ?, ?, ?, ?)`
      );
      insertRole.run(
        'ketua_dpc',
        'Ketua DPC',
        'Pimpinan tingkat DPC yang menerima dan meneruskan aspirasi serta mengelola kegiatan di unit DPC terkait.',
        1,
        0
      );
      insertRole.run(
        'sekretaris_dpc',
        'Sekretaris DPC',
        'Sekretaris tingkat DPC yang mengelola administrasi, surat-menyurat, dan tindak lanjut aspirasi unit DPC terkait.',
        1,
        0
      );

      // 3. Grant aspiration inbox & forwarding permissions to Admin, Ketua & Sekretaris DPD/DPC, and view_assigned to pengurus
      const extraGrants: Record<string, string[]> = {
        superadmin: ['submissions:manage', 'submissions:view_assigned', 'submissions:create'],
        ketua_dpd: ['submissions:manage', 'submissions:view_assigned', 'submissions:create'],
        sekretaris_dpd: ['submissions:manage', 'submissions:view_assigned', 'submissions:create'],
        wakil_ketua_dpd: ['submissions:view_assigned', 'submissions:create'],
        pengurus_dpd: ['submissions:view_assigned', 'submissions:create'],
        pengurus_dpc: ['submissions:view_assigned', 'submissions:create'],
        ketua_dpc: [
          'dashboard:view', 'members:view', 'members:create', 'members:update', 'units:view',
          'content:view', 'content:create', 'content:update', 'content:approve',
          'elections:view', 'elections:vote',
          'finance:view', 'finance:create', 'finance:export',
          'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
          'submissions:manage', 'submissions:view_assigned', 'submissions:create',
        ],
        sekretaris_dpc: [
          'dashboard:view', 'members:view', 'members:create', 'members:update', 'units:view',
          'content:view', 'content:create', 'content:update',
          'elections:view', 'elections:vote',
          'finance:view', 'finance:create', 'finance:export',
          'correspondence:view', 'correspondence:manage',
          'meetings:view', 'meetings:manage',
          'submissions:manage', 'submissions:view_assigned', 'submissions:create',
        ],
      };

      const findRole = db.prepare(`SELECT id FROM roles WHERE code = ?`);
      const findPerm = db.prepare(`SELECT id FROM permissions WHERE code = ?`);
      const insertRP = db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`);

      for (const [roleCode, permCodes] of Object.entries(extraGrants)) {
        const role = findRole.get(roleCode) as { id: number } | undefined;
        if (!role) continue;
        for (const pCode of permCodes) {
          const perm = findPerm.get(pCode) as { id: number } | undefined;
          if (perm) {
            insertRP.run(role.id, perm.id);
          }
        }
      }
    },
  },
  {
    version: 6,
    name: 'v6_bendahara_roles_and_finance_manage',
    up: (db) => {
      // 1. Add granular finance edit & delete permissions
      const insertPerm = db.prepare(
        `INSERT OR IGNORE INTO permissions (code, module, action, description) VALUES (?, ?, ?, ?)`
      );
      insertPerm.run('finance:update', 'finance', 'update', 'Mengubah atau mengoreksi data transaksi keuangan');
      insertPerm.run('finance:delete', 'finance', 'delete', 'Menghapus transaksi keuangan yang salah catat');

      // 2. Add Bendahara DPD and Bendahara DPC system roles
      const insertRole = db.prepare(
        `INSERT OR IGNORE INTO roles (code, name, description, is_system, is_approver_official) VALUES (?, ?, ?, ?, ?)`
      );
      insertRole.run(
        'bendahara_dpd',
        'Bendahara DPD',
        'Bendahara tingkat DPD yang mengelola pencatatan, pembaruan, penghapusan, dan pelaporan keuangan organisasi.',
        1,
        0
      );
      insertRole.run(
        'bendahara_dpc',
        'Bendahara DPC',
        'Bendahara tingkat DPC yang mengelola pencatatan, pembaruan, penghapusan, dan pelaporan keuangan pada unit DPC terkait.',
        1,
        0
      );

      // 3. Grant permissions: finance:update & finance:delete ONLY to superadmin, ketua_dpd, ketua_dpc, bendahara_dpd, bendahara_dpc
      const grants: Record<string, string[]> = {
        superadmin: ['finance:update', 'finance:delete'],
        ketua_dpd: ['finance:create', 'finance:update', 'finance:delete'],
        ketua_dpc: ['finance:update', 'finance:delete'],
        bendahara_dpd: [
          'dashboard:view',
          'units:view',
          'members:view',
          'content:view',
          'elections:view',
          'elections:vote',
          'finance:view',
          'finance:create',
          'finance:update',
          'finance:delete',
          'finance:approve_public',
          'finance:export',
          'correspondence:view',
          'meetings:view',
          'submissions:create',
        ],
        bendahara_dpc: [
          'dashboard:view',
          'units:view',
          'members:view',
          'content:view',
          'elections:view',
          'elections:vote',
          'finance:view',
          'finance:create',
          'finance:update',
          'finance:delete',
          'finance:export',
          'correspondence:view',
          'meetings:view',
          'submissions:create',
        ],
      };

      const findRole = db.prepare(`SELECT id FROM roles WHERE code = ?`);
      const findPerm = db.prepare(`SELECT id FROM permissions WHERE code = ?`);
      const insertRP = db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`);

      for (const [roleCode, permCodes] of Object.entries(grants)) {
        const role = findRole.get(roleCode) as { id: number } | undefined;
        if (!role) continue;
        for (const pCode of permCodes) {
          const perm = findPerm.get(pCode) as { id: number } | undefined;
          if (perm) {
            insertRP.run(role.id, perm.id);
          }
        }
      }
    },
  },
  {
    version: 7,
    name: 'v7_ketua_dpc_finance_approve_public',
    up: (db) => {
      const role = db.prepare(`SELECT id FROM roles WHERE code = 'ketua_dpc'`).get() as { id: number } | undefined;
      const perm = db.prepare(`SELECT id FROM permissions WHERE code = 'finance:approve_public'`).get() as
        | { id: number }
        | undefined;
      if (role && perm) {
        db.prepare(`INSERT OR IGNORE INTO role_permissions (role_id, permission_id) VALUES (?, ?)`).run(
          role.id,
          perm.id
        );
      }
    },
  },
  {
    version: 8,
    name: 'v8_per_unit_leadership_periods',
    up: (db) => {
      const cols = (db.prepare(`PRAGMA table_info(leadership_periods)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!cols.includes('unit_id')) {
        db.exec(`ALTER TABLE leadership_periods ADD COLUMN unit_id INTEGER REFERENCES organizational_units(id) ON DELETE CASCADE;`);
      }
      db.exec(`UPDATE leadership_periods SET unit_id = 1 WHERE unit_id IS NULL;`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_leadership_periods_unit_status ON leadership_periods(unit_id, status);`);
      // Extend any existing active sessions so users do not get logged out unexpectedly
      db.exec(`UPDATE sessions SET expires_at = '2099-12-31T23:59:59.000Z' WHERE revoked_at IS NULL;`);
    },
  },
  {
    version: 9,
    name: 'v9_member_work_details',
    up: (db) => {
      const cols = (db.prepare(`PRAGMA table_info(members)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!cols.includes('job_position')) {
        db.exec(`ALTER TABLE members ADD COLUMN job_position TEXT;`);
      }
      if (!cols.includes('birth_date')) {
        db.exec(`ALTER TABLE members ADD COLUMN birth_date TEXT;`);
      }
      if (!cols.includes('work_unit')) {
        db.exec(`ALTER TABLE members ADD COLUMN work_unit TEXT;`);
      }
    },
  },
  {
    version: 10,
    name: 'v10_pg_parity_columns',
    up: (db) => {
      const memberCols = (db.prepare(`PRAGMA table_info(members)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!memberCols.includes('avatar_data_url')) {
        db.exec(`ALTER TABLE members ADD COLUMN avatar_data_url TEXT;`);
      }

      const userCols = (db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!userCols.includes('firebase_uid')) {
        db.exec(`ALTER TABLE users ADD COLUMN firebase_uid TEXT;`);
      }
      if (!userCols.includes('avatar_data_url')) {
        db.exec(`ALTER TABLE users ADD COLUMN avatar_data_url TEXT;`);
      }

      const attachmentCols = (db.prepare(`PRAGMA table_info(attachments)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!attachmentCols.includes('content_base64')) {
        db.exec(`ALTER TABLE attachments ADD COLUMN content_base64 TEXT;`);
      }
    },
  },
  {
    version: 11,
    name: 'v11_appointments_position_group_check',
    up: (db) => {
      db.exec(`
        CREATE TABLE appointments_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
          unit_id INTEGER NOT NULL REFERENCES organizational_units(id) ON DELETE CASCADE,
          period_id INTEGER NOT NULL REFERENCES leadership_periods(id) ON DELETE CASCADE,
          position_title TEXT NOT NULL,
          position_group TEXT NOT NULL DEFAULT 'pengurus' CHECK (position_group IN ('ketua', 'wakil_ketua', 'sekretaris', 'bendahara', 'pengurus', 'pimpinan', 'sekretariat', 'koorbid_roadmap')),
          is_public_visible INTEGER NOT NULL DEFAULT 0,
          is_dummy INTEGER NOT NULL DEFAULT 0,
          start_date TEXT NOT NULL,
          end_date TEXT,
          status TEXT NOT NULL DEFAULT 'aktif' CHECK (status IN ('aktif', 'selesai')),
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          created_by INTEGER REFERENCES users(id) ON DELETE SET NULL
        );
        INSERT INTO appointments_new (
          id, member_id, unit_id, period_id, position_title, position_group,
          is_public_visible, is_dummy, start_date, end_date, status, created_at, created_by
        )
        SELECT
          id, member_id, unit_id, period_id, position_title, position_group,
          is_public_visible, is_dummy, start_date, end_date, status, created_at, created_by
        FROM appointments;
        DROP TABLE appointments;
        ALTER TABLE appointments_new RENAME TO appointments;
        CREATE INDEX IF NOT EXISTS idx_appointments_period_unit ON appointments(period_id, unit_id);
      `);
    },
  },
  {
    version: 12,
    name: 'v12_remove_aspirations_rbac',
    up: (db) => {
      db.exec(`
        DELETE FROM role_permissions WHERE permission_id IN (SELECT id FROM permissions WHERE module = 'submissions');
        DELETE FROM permissions WHERE module = 'submissions';
        DELETE FROM role_permissions WHERE role_id IN (SELECT id FROM roles WHERE code = 'petugas_aspirasi');
        DELETE FROM user_roles WHERE role_id IN (SELECT id FROM roles WHERE code = 'petugas_aspirasi');
        DELETE FROM roles WHERE code = 'petugas_aspirasi';
        DELETE FROM notifications WHERE category = 'aspirasi' OR link_tab = 'submissions';
      `);
    },
  },
  {
    version: 13,
    name: 'v13_member_kedudukan_column',
    up: (db) => {
      const cols = (db.prepare(`PRAGMA table_info(members)`).all() as Array<{ name: string }>).map(
        (c) => c.name
      );
      if (!cols.includes('kedudukan')) {
        db.exec(`ALTER TABLE members ADD COLUMN kedudukan TEXT;`);
      }
    },
  },
];
