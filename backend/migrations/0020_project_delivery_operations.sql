-- Batch 10: internal project delivery and team operations.
-- Customer-visible milestones remain separate from private team tasks.

CREATE TABLE IF NOT EXISTS project_team_members (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 200),
    email TEXT UNIQUE,
    role TEXT NOT NULL DEFAULT 'Team member' CHECK(length(role) BETWEEN 1 AND 80),
    active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_owner_assignments (
    project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES project_team_members(id) ON DELETE RESTRICT,
    assigned_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
    description TEXT NOT NULL DEFAULT '' CHECK(length(description) <= 4000),
    status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','in_progress','blocked','done')),
    priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
    assignee_id TEXT REFERENCES project_team_members(id) ON DELETE SET NULL,
    due_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS project_activity (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    task_id TEXT REFERENCES project_tasks(id) ON DELETE SET NULL,
    member_id TEXT REFERENCES project_team_members(id) ON DELETE SET NULL,
    actor_type TEXT NOT NULL DEFAULT 'admin' CHECK(actor_type IN ('admin','team_member','system')),
    activity_type TEXT NOT NULL CHECK(length(activity_type) BETWEEN 1 AND 80),
    detail TEXT NOT NULL DEFAULT '' CHECK(length(detail) <= 500),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS project_owner_member_idx ON project_owner_assignments(member_id);
CREATE INDEX IF NOT EXISTS project_tasks_project_status_due ON project_tasks(project_id,status,due_at);
CREATE INDEX IF NOT EXISTS project_tasks_assignee_status ON project_tasks(assignee_id,status,due_at);
CREATE INDEX IF NOT EXISTS project_activity_project_created ON project_activity(project_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS project_team_members_active_name ON project_team_members(active,name COLLATE NOCASE);

CREATE TRIGGER IF NOT EXISTS project_task_insert_guard
BEFORE INSERT ON project_tasks
WHEN NOT EXISTS(SELECT 1 FROM projects WHERE id=NEW.project_id AND status='active')
 OR (SELECT COUNT(*) FROM project_tasks WHERE project_id=NEW.project_id)>=500
 OR (NEW.assignee_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_team_members WHERE id=NEW.assignee_id AND active=1))
BEGIN SELECT RAISE(ABORT,'Project task unavailable'); END;

CREATE TRIGGER IF NOT EXISTS project_task_update_guard
BEFORE UPDATE ON project_tasks
WHEN NEW.id!=OLD.id OR NEW.project_id!=OLD.project_id
 OR NOT EXISTS(SELECT 1 FROM projects WHERE id=OLD.project_id AND status='active')
 OR (NEW.assignee_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM project_team_members WHERE id=NEW.assignee_id AND active=1))
BEGIN SELECT RAISE(ABORT,'Project task unavailable'); END;
