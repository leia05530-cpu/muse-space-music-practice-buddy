import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey(),
  displayName: text("display_name").notNull().default(""),
  instrument: text("instrument").notNull().default(""),
  level: text("level").notNull().default("刚开始"),
  goal: text("goal").notNull().default(""),
  dailyMinutes: integer("daily_minutes").notNull().default(20),
  bpm: integer("bpm").notNull().default(72),
  beatsPerBar: integer("beats_per_bar").notNull().default(4),
  onboarded: integer("onboarded").notNull().default(0),
});

export const pieces = sqliteTable("pieces", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  source: text("source").notNull().default(""),
  status: text("status", { enum: ["想练", "练习中", "熟练", "暂停"] }).notNull().default("练习中"),
  focus: text("focus").notNull().default(""),
  nextStep: text("next_step").notNull().default(""),
  isExample: integer("is_example").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const sessions = sqliteTable("sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  pieceId: integer("piece_id"),
  pieceTitle: text("piece_title").notNull().default(""),
  date: text("date").notNull(),
  minutes: integer("minutes").notNull().default(15),
  focus: text("focus").notNull().default(""),
  feeling: text("feeling", { enum: ["顺畅", "有点卡", "很卡"] }).notNull().default("有点卡"),
  note: text("note").notNull().default(""),
  nextStep: text("next_step").notNull().default(""),
  isExample: integer("is_example").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});
