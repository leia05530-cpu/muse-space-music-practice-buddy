DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE profile (
  id INTEGER PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  instrument TEXT NOT NULL DEFAULT '',
  level TEXT NOT NULL DEFAULT '刚开始',
  goal TEXT NOT NULL DEFAULT '',
  daily_minutes INTEGER NOT NULL DEFAULT 20,
  bpm INTEGER NOT NULL DEFAULT 72,
  beats_per_bar INTEGER NOT NULL DEFAULT 4,
  onboarded INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE pieces (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT '练习中',
  focus TEXT NOT NULL DEFAULT '',
  next_step TEXT NOT NULL DEFAULT '',
  is_example INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  piece_id INTEGER,
  piece_title TEXT NOT NULL DEFAULT '',
  date TEXT NOT NULL,
  minutes INTEGER NOT NULL DEFAULT 15,
  focus TEXT NOT NULL DEFAULT '',
  feeling TEXT NOT NULL DEFAULT '有点卡',
  note TEXT NOT NULL DEFAULT '',
  next_step TEXT NOT NULL DEFAULT '',
  is_example INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
